import { useState } from 'react';
import { Monitor, Tv } from 'lucide-react';
import pcSetupImg from '../assets/images/rc_pc_setup_1796258837995.jpg';
import psSetupImg from '../assets/images/rc_ps_setup_1796258839476.jpg';

interface DeviceVisualProps {
  kind: 'PC' | 'TV';
  category?: string;
  unitName?: string;
  compact?: boolean;
}

export function DeviceVisual({ kind, category = '', unitName = '', compact = false }: DeviceVisualProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const src = kind === 'PC' ? pcSetupImg : psSetupImg;
  const altText =
    kind === 'PC'
      ? `Setup PC Gaming ${unitName || ''}`.trim()
      : `Setup PlayStation ${category || ''} ${unitName || ''}`.trim();

  if (imgFailed) {
    const FallbackIcon = kind === 'PC' ? Monitor : Tv;
    return (
      <div
        className={`w-full ${compact ? 'h-20' : 'h-28'} rounded-lg bg-gradient-to-br from-slate-900 via-[#0a142c] to-slate-950 border border-slate-800 flex flex-col items-center justify-center gap-1 text-sky-400`}
      >
        <FallbackIcon className="w-7 h-7" />
        <span className="text-[11px] font-mono-tabular text-slate-300">
          {category || kind}
        </span>
      </div>
    );
  }

  return (
    <div
      className={`relative w-full ${compact ? 'h-20' : 'h-28'} rounded-lg overflow-hidden border ${
        kind === 'PC' ? 'border-sky-500/35' : 'border-violet-500/35'
      } bg-[#070c1b]`}
    >
      <img
        src={src}
        alt={altText}
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
        className="w-full h-full object-cover object-center"
      />
      <div className="absolute inset-0 bg-gradient-to-t from-[#070c1b]/70 via-transparent to-transparent pointer-events-none" />
    </div>
  );
}
