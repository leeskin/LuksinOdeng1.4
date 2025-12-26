
import React, { useState, useEffect } from 'react';
import Header from './components/Header';
import ProductInput from './components/ProductInput';
import ScriptDisplay from './components/ScriptDisplay';
import SettingsModal from './components/SettingsModal';
import { GenerateParams, ProductScript, SavedScript, ScriptSegment } from './types';
import { analyzeProductWithVisual, generateContextualImage, delay } from './services/geminiService';

const STORAGE_KEY = 'lookchin_oden_history_v2';
const DELAY_AFTER_SCRIPT = 10000;   // พัก 10 วินาทีหลังสคริปต์เสร็จ
const DELAY_BETWEEN_IMAGES = 15000; // พัก 15 วินาทีระหว่างรูปภาพ (Strict Rule)

const App: React.FC = () => {
  const [isLoading, setIsLoading] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [script, setScript] = useState<ProductScript | null>(null);
  const [heroImage, setHeroImage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<SavedScript[]>([]);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);

  useEffect(() => {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      try { setHistory(JSON.parse(saved)); } catch (e) { localStorage.removeItem(STORAGE_KEY); }
    }
    const savedKey = localStorage.getItem('gemini_api_key');
    if (!savedKey) {
      setTimeout(() => setIsSettingsOpen(true), 1500);
    }
  }, []);

  const handleGenerate = async (params: GenerateParams) => {
    if (!localStorage.getItem('gemini_api_key')) {
      setError('ไม่พบ API Key: กรุณากรอก Key ในหน้าการตั้งค่าก่อนเริ่ม');
      setIsSettingsOpen(true);
      return;
    }

    // กฎเหล็ก: ล็อค UI ทันทีและห้ามกดซ้ำ
    setIsLoading(true);
    setError(null);
    setScript(null);
    setHeroImage(params.productImage || null);
    
    try {
      // ขั้นตอนที่ 1: สร้าง Script (Text) ให้เสร็จก่อน
      setStatusMessage('กำลังวิเคราะห์สินค้าด้วย Intelligence Engine (Flash)...');
      const result = await analyzeProductWithVisual(params);
      
      setScript(result.script);
      if (result.heroImageBase64) setHeroImage(result.heroImageBase64);
      
      // หน่วงเวลาหลังสคริปต์เสร็จ 10 วินาที
      setStatusMessage('สคริปต์เสร็จแล้ว (กำลังพักระบบ 10 วินาทีเพื่อความปลอดภัย...)');
      await delay(DELAY_AFTER_SCRIPT);

      // เลื่อนหน้าจอไปที่ส่วนสคริปต์
      setTimeout(() => document.getElementById('script-section')?.scrollIntoView({ behavior: 'smooth' }), 100);

      // ขั้นตอนที่ 2: Sequential Image Generation (ทำทีละรูปเท่านั้น)
      const updatedSegments = [...result.script.segments];
      const visualRef = result.heroImageBase64 || params.productImage;
      const totalScenes = updatedSegments.length;

      for (let i = 0; i < totalScenes; i++) {
        const currentLabel = `ฉากที่ ${i + 1}/${totalScenes}`;
        
        // กฎเหล็ก: พัก 15 วินาทีก่อนเริ่มรูปถัดไป (ยกเว้นรูปแรก)
        if (i > 0) {
          setStatusMessage(`กำลังรอคิวงานสำหรับ ${currentLabel} (ระบบพัก 15 วินาทีเพื่อป้องกันโควตาเต็ม...)`);
          await delay(DELAY_BETWEEN_IMAGES);
        }

        setStatusMessage(`กำลังสร้างรูปภาพประกอบสำหรับ ${currentLabel} (Flash Image)...`);
        
        try {
          const imageUrl = await generateContextualImage(
            updatedSegments[i].imagePrompt, 
            result.script.visualSpecs,
            visualRef
          );
          
          updatedSegments[i] = { ...updatedSegments[i], imageUrl };
          
          // อัปเดต UI ทันทีเพื่อให้ผู้ใช้เห็นความคืบหน้าแบบ Real-time
          setScript(prev => prev ? { ...prev, segments: [...updatedSegments] } : null);
        } catch (imgErr: any) {
          console.error(`Error in Scene ${i}:`, imgErr);
          // หากเกิดความผิดพลาดระหว่างทาง ให้หยุดทำงานทันที
          throw imgErr; 
        }
      }

      // บันทึกผลงาน
      const finalScript = { ...result.script, segments: updatedSegments };
      const newEntry: SavedScript = {
        id: Math.random().toString(36).substring(7),
        timestamp: Date.now(),
        params,
        script: finalScript,
      };
      
      const newHistory = [newEntry, ...history.slice(0, 9)];
      setHistory(newHistory);
      
      const slimHistory = newHistory.map(h => ({
        ...h,
        params: { ...h.params, productImage: undefined },
        script: { ...h.script, segments: h.script.segments.map(s => ({ ...s, imageUrl: undefined })) }
      }));
      localStorage.setItem(STORAGE_KEY, JSON.stringify(slimHistory));

      setStatusMessage('กระบวนการผลิตเสร็จสมบูรณ์ 100%');

    } catch (err: any) {
      console.error("Workflow Failure:", err);
      const errorMsg = err.message || "";
      const isQuotaError = errorMsg.includes("429") || 
                          errorMsg.includes("QUOTA_EXCEEDED") || 
                          errorMsg.includes("RESOURCE_EXHAUSTED") ||
                          errorMsg.includes("limit");
      
      if (isQuotaError) {
        setError('Error 429: โควตาการใช้งานเต็ม (Free Tier มีขีดจำกัดความถี่) กรุณารอสัก 2-5 นาทีแล้วลองใหม่ หรือตรวจสอบ API Key');
      } else {
        setError('การทำงานขัดข้อง: ' + (errorMsg || 'ไม่สามารถประมวลผลได้ในขณะนี้'));
      }
    } finally {
      setIsLoading(false);
      setStatusMessage('');
    }
  };

  const loadFromHistory = (item: SavedScript) => {
    setScript(item.script);
    setHeroImage(item.params.productImage || null);
    setError(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    setTimeout(() => document.getElementById('script-section')?.scrollIntoView({ behavior: 'smooth' }), 300);
  };

  return (
    <div className="min-h-screen selection:bg-amber-500 selection:text-black pb-20 overflow-x-hidden">
      <div className="container mx-auto max-w-7xl relative">
        <Header onOpenSettings={() => setIsSettingsOpen(true)} />
        
        <main className="px-6">
          <ProductInput 
            onGenerate={handleGenerate} 
            isLoading={isLoading} 
            statusMessage={statusMessage} 
          />

          {error && (
            <div className="max-w-2xl mx-auto mb-24 p-10 luxury-surface border-red-500/20 rounded-[3rem] text-red-500 text-[10px] uppercase tracking-[0.5em] font-black text-center animate-pulse">
              {error}
            </div>
          )}

          <div id="script-section" className="scroll-mt-32">
            {script && <ScriptDisplay script={script} heroImage={heroImage || undefined} />}
          </div>

          {history.length > 0 && (
            <div className="max-w-5xl mx-auto mt-48 pb-20">
              <div className="flex items-center gap-8 mb-16">
                <h3 className="text-[11px] font-black uppercase tracking-[0.6em] text-zinc-600 whitespace-nowrap">Archives / คลังผลงาน</h3>
                <div className="h-px w-full bg-zinc-900"></div>
                <button onClick={() => { if(confirm('ล้างประวัติ?')) { setHistory([]); localStorage.removeItem(STORAGE_KEY); } }} className="text-[9px] font-black uppercase tracking-widest text-zinc-800 hover:text-red-500 transition-all">ล้างคลัง</button>
              </div>
              
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
                {history.map((item) => (
                  <div key={item.id} onClick={() => loadFromHistory(item)} className="luxury-surface p-8 rounded-[3rem] cursor-pointer group hover:border-amber-500/30 transition-all duration-700 hover:-translate-y-2">
                    <div className="space-y-6">
                      <div className="aspect-video w-full rounded-[2rem] bg-zinc-950 overflow-hidden border border-white/5 flex items-center justify-center">
                        <span className="text-[8px] font-black uppercase text-zinc-800 tracking-widest">Saved Content</span>
                      </div>
                      <div className="px-2 space-y-2">
                        <h4 className="text-sm font-black text-zinc-100 truncate uppercase tracking-widest">{item.script.title}</h4>
                        <div className="text-[8px] font-black tracking-widest text-zinc-700">{new Date(item.timestamp).toLocaleString('th-TH')}</div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </main>
      </div>

      <footer className="mt-40 py-32 border-t border-white/5 text-center px-6">
        <div className="text-xs font-black gold-highlight uppercase tracking-[1em] mb-4">ฟาร์มคลิปลูกชิ้นโอเด้ง 1.0</div>
        <p className="text-[10px] font-bold text-zinc-700 uppercase tracking-[0.5em] max-w-sm mx-auto leading-loose italic">Precision Sequential Flash Intelligence.</p>
      </footer>

      <SettingsModal isOpen={isSettingsOpen} onClose={() => setIsSettingsOpen(false)} />
    </div>
  );
};

export default App;
