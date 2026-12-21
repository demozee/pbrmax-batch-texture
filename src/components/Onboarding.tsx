// Four steps over the create page, for someone who opens the workbench for the first time: where a texture
// comes in, where the instruction goes, the button that starts the run, and what appears once it finishes.
// The first visit shows it by itself; after that it only comes back when asked to from the rail's question
// mark. Finishing it or skipping it is remembered, so it never interrupts the same person twice.
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, ArrowRight, X } from "lucide-react";

const steps = [
  { at: "[data-tour='input']", title: "第一步 · 拿一张贴图",
    text: "点这里选文件，或者把图片 / ZIP 直接拖进来。没有现成的图，就点上面的「示例材质」挑一张。" },
  { at: "[data-tour='instruction']", title: "第二步 · 写一句话",
    text: "在这个框里写这张贴图要改成什么，例如「把屋顶瓦的颜色换掉」。下面几排是可以不填的变量。" },
  { at: "[data-tour='generate']", title: "第三步 · 生成",
    text: "写好后点这里的「生成 PBR 贴图」。生成时画布上方会显示进度，完成后出现「生成完成」。" },
  { at: "[data-tour='viewer']", title: "第四步 · 查看和下载",
    text: "底部工具条出现改图结果和各通道，点缩略图逐个看。右下角「下载 ZIP」下载这一张，左栏底部「下载项目 ZIP」下载整个项目。" },
] as const;

function remember() {
  try { localStorage.setItem("pbr.onboarded", "1"); } catch { /* then it simply comes back next visit */ }
}

export function Onboarding({ active, run }: { active: boolean; run: number }) {
  const [step, setStep] = useState(-1);
  // The visit this showing belongs to: the first one, or one that asked for the tour again.
  const seen = useRef(-1);
  const first = useRef<boolean | null>(null);
  if (first.current === null) {
    try { first.current = localStorage.getItem("pbr.onboarded") !== "1"; } catch { first.current = false; }
  }
  const [spot, setSpot] = useState({ left: 0, top: 0, width: 0, height: 0 });
  const [card, setCard] = useState({ left: 0, top: 0 });
  const cardRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!active) { setStep(-1); return; }
    if (seen.current === run) return;
    seen.current = run;
    if (first.current || run > 0) { first.current = false; setStep(0); }
  }, [active, run]);

  const close = () => { remember(); setStep(-1); };

  // The cut-out follows the step's target: scrolled into view first, then measured again on every resize.
  useLayoutEffect(() => {
    if (step < 0) return;
    const target = document.querySelector<HTMLElement>(steps[step].at);
    if (!target) { setStep(step < steps.length - 1 ? step + 1 : -1); return; }
    const place = () => {
      const box = target.getBoundingClientRect();
      const pad = 8;
      const width = Math.max(box.width + pad * 2, 44);
      const height = Math.max(box.height + pad * 2, 44);
      const left = Math.min(Math.max(box.left - pad, 8), innerWidth - width - 8);
      const top = Math.min(Math.max(box.top - pad, 8), innerHeight - height - 8);
      setSpot({ left, top, width, height });
      // The card goes over the cut-out when that is large enough to hold it, otherwise beside it.
      const cardWidth = Math.min(320, innerWidth - 32);
      const cardHeight = cardRef.current?.offsetHeight ?? 150;
      if (box.width > cardWidth + 48 && box.height > cardHeight + 48) {
        setCard({ left: Math.min(box.left + 24, innerWidth - cardWidth - 8), top: Math.min(box.top + 24, innerHeight - cardHeight - 8) });
      } else if (top + height + 16 + cardHeight < innerHeight) {
        setCard({ left: Math.min(Math.max(box.left, 16), innerWidth - cardWidth - 16), top: top + height + 16 });
      } else {
        setCard({ left: Math.min(Math.max(box.left, 16), innerWidth - cardWidth - 16), top: Math.max(top - cardHeight - 16, 16) });
      }
    };
    target.scrollIntoView({ block: "center" });
    place();
    const again = () => place();
    addEventListener("resize", again);
    return () => removeEventListener("resize", again);
  }, [step]);

  useEffect(() => {
    if (step < 0) return;
    cardRef.current?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") close(); };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [step]);

  if (step < 0) return null;
  const last = step === steps.length - 1;
  const spotStyle: CSSProperties = { left: spot.left, top: spot.top, width: spot.width, height: spot.height };
  const cardStyle: CSSProperties = { left: card.left, top: card.top };
  return createPortal(<>
    <div className="tour-spot" style={spotStyle} aria-hidden="true" />
    <div className="tour-card" role="dialog" aria-modal="true" aria-label={steps[step].title} style={cardStyle} tabIndex={-1} ref={cardRef}>
      <p className="tour-count">第 {step + 1} / {steps.length} 步</p>
      <h3>{steps[step].title}</h3>
      <p className="tour-text">{steps[step].text}</p>
      <div className="tour-actions">
        <button type="button" className="tour-skip" onClick={close}><X size={13} /> 跳过引导</button>
        {step > 0 && <button type="button" onClick={() => setStep(step - 1)}><ArrowLeft size={13} /> 上一步</button>}
        <button type="button" className="tour-next" onClick={() => (last ? close() : setStep(step + 1))}>
          {last ? "完成" : "下一步"} {last ? undefined : <ArrowRight size={13} />}
        </button>
      </div>
    </div>
  </>, document.body);
}
