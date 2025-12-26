
import { GoogleGenAI, Modality } from "@google/genai";
import { GenerateParams, ProductScript, VoiceName } from "../types";

/**
 * ดึง API Key ล่าสุดจาก localStorage
 */
const getApiKey = (): string => {
  const key = localStorage.getItem('gemini_api_key');
  if (!key || key.trim() === "") {
    throw new Error("API_KEY_MISSING");
  }
  return key.trim();
};

/**
 * ฟังก์ชันสำหรับการรอ (Delay) ตามเวลาที่กำหนด (ms)
 */
export const delay = (ms: number) => new Promise(res => setTimeout(res, ms));

/**
 * ระบบ Retry อัตโนมัติ (Exponential Backoff)
 * ปรับปรุงให้พักรอนานขึ้นเป็นพิเศษ (30 วินาที) เมื่อเจอ Error 429
 */
const withRetry = async <T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> => {
  let lastError: any;
  for (let i = 0; i < maxRetries; i++) {
    try {
      return await fn();
    } catch (err: any) {
      lastError = err;
      const errorMsg = err.message || "";
      // ตรวจสอบ Error 429 หรือ Resource Exhausted อย่างละเอียด
      const isRateLimit = err.status === 429 || 
                          errorMsg.includes("429") || 
                          errorMsg.includes("QUOTA_EXCEEDED") || 
                          errorMsg.includes("RESOURCE_EXHAUSTED") ||
                          errorMsg.includes("limit");
      
      if (isRateLimit && i < maxRetries - 1) {
        // เมื่อเจอ 429 ให้หยุดพักนานขึ้น (30 วินาทีในรอบแรก, 60 วินาทีในรอบสอง)
        const waitTime = 30000 * (i + 1); 
        console.warn(`[Rate Limit Detected] พักระบบชั่วคราว ${waitTime / 1000} วินาที... (Retry ${i + 1}/${maxRetries})`);
        await delay(waitTime);
        continue;
      }
      throw err;
    }
  }
  throw lastError;
};

/**
 * สร้าง Instance ของ GenAI ใหม่ทุกครั้งที่มีการเรียกใช้ (ป้องกันปัญหา Key เก่าค้าง)
 */
const getAI = () => new GoogleGenAI({ apiKey: getApiKey() });

/**
 * ขั้นตอนที่ 1: วิเคราะห์สินค้าและสร้างสคริปต์
 * ใช้โมเดล 'gemini-3-flash-preview' (รุ่น Flash ที่ดีที่สุดสำหรับ Text)
 */
export const analyzeProductWithVisual = async (params: GenerateParams): Promise<{ script: ProductScript, heroImageBase64?: string }> => {
  return await withRetry(async () => {
    const ai = getAI();
    const { url, durationSeconds, tone, productImage } = params;
    
    const prompt = `คุณคือผู้เชี่ยวชาญด้านการวิเคราะห์สินค้าและ Content Creator ระดับพรีเมียม
วิเคราะห์สินค้าจากลิงก์: ${url}
เป้าหมาย: สร้างสคริปต์วิดีโอ 9:16 ความยาว ${durationSeconds} วินาที โทน ${tone}

ให้ผลลัพธ์เป็น JSON เท่านั้น:
{
  "title": "ชื่อคลิป",
  "description": "สรุปสินค้า",
  "visualSpecs": "Detailed physical description (colors, shapes, materials)",
  "segments": [
    {
      "time": "0:00-0:05",
      "visual": "คำอธิบายภาพ",
      "dialogue": "บทพูดภาษาไทย",
      "imagePrompt": "Detailed English image generation prompt (High-end studio photography)"
    }
  ],
  "keyHighlights": ["จุดเด่น 1", "จุดเด่น 2"]
}`;

    const contentParts: any[] = [{ text: prompt }];
    if (productImage) {
      const cleanBase64 = productImage.split(';base64,').pop() || "";
      const mimeType = productImage.split(';')[0].split(':')[1] || "image/png";
      contentParts.push({ inlineData: { data: cleanBase64, mimeType } });
    }

    // เรียกใช้โมเดล Flash เท่านั้น
    const response = await ai.models.generateContent({
      model: 'gemini-3-flash-preview', 
      contents: { parts: contentParts },
      config: {
        tools: [{ googleSearch: {} }],
        responseMimeType: "application/json"
      }
    });

    const data = JSON.parse(response.text.trim());
    const sources = response.candidates?.[0]?.groundingMetadata?.groundingChunks?.map((chunk: any) => ({
      title: chunk.web?.title || 'ข้อมูลอ้างอิง',
      uri: chunk.web?.uri || ''
    })).filter((s: any) => s.uri) || [];

    return { script: { ...data, sources }, heroImageBase64: productImage };
  });
};

/**
 * ขั้นตอนที่ 2: สร้างภาพประกอบ (Image Generation)
 * ใช้โมเดล 'gemini-2.5-flash-image' (รุ่น Flash สำหรับงานภาพ)
 */
export const generateContextualImage = async (prompt: string, visualSpecs: string, base64DataUrl?: string): Promise<string> => {
  return await withRetry(async () => {
    const ai = getAI();
    let imagePart: any = null;
    
    if (base64DataUrl && base64DataUrl.includes('base64,')) {
      const dataPart = base64DataUrl.split('base64,')[1].trim();
      const mimeType = base64DataUrl.split(';')[0].split(':')[1] || "image/png";
      imagePart = { inlineData: { data: dataPart, mimeType } };
    }

    const masterPrompt = `Commercial photography of ${visualSpecs}. SCENE: ${prompt}. Cinematic lighting, luxury aesthetic, sharp focus, 8k.`;
    const contentParts: any[] = [{ text: masterPrompt }];
    if (imagePart) contentParts.push(imagePart);

    // เรียกใช้โมเดล Flash Image
    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash-image', 
      contents: { parts: contentParts },
      config: { imageConfig: { aspectRatio: "9:16" } }
    });

    for (const part of response.candidates[0].content.parts) {
      if (part.inlineData) return `data:image/png;base64,${part.inlineData.data}`;
    }
    throw new Error("Image Generation Failed");
  });
};

/**
 * สร้างเสียงบรรยาย (TTS)
 */
export const generateSpeech = async (text: string, voice: VoiceName): Promise<AudioBuffer> => {
  return await withRetry(async () => {
    const ai = getAI();
    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash-preview-tts",
      contents: [{ parts: [{ text }] }],
      config: {
        responseModalities: [Modality.AUDIO],
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } },
      },
    });
    const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
    if (!base64Audio) throw new Error("Audio Data Missing");
    const audioContext = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 });
    return await decodeAudioData(decode(base64Audio), audioContext, 24000, 1);
  });
};

function decode(base64: string): Uint8Array {
  const binaryString = atob(base64);
  const bytes = new Uint8Array(binaryString.length);
  for (let i = 0; i < binaryString.length; i++) bytes[i] = binaryString.charCodeAt(i);
  return bytes;
}

async function decodeAudioData(data: Uint8Array, ctx: AudioContext, sampleRate: number, numChannels: number): Promise<AudioBuffer> {
  const dataInt16 = new Int16Array(data.buffer);
  const frameCount = dataInt16.length / numChannels;
  const buffer = ctx.createBuffer(numChannels, frameCount, sampleRate);
  for (let channel = 0; channel < numChannels; channel++) {
    const channelData = buffer.getChannelData(channel);
    for (let i = 0; i < frameCount; i++) channelData[i] = dataInt16[i * numChannels + channel] / 32768.0;
  }
  return buffer;
}
