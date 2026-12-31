import React from 'react';
import { ArrowLeft } from 'lucide-react';

export default function HudTop({
  statusText,
  statusMode,
  inferenceMs,
  stringCount,
  lastNote,
  onBack,
}) {
  return (
    <header className="hud-top">
      <div className="hud-top-left">
        {onBack && (
          <button
            type="button"
            className="btn-back"
            onClick={onBack}
            title="Voltar à tela inicial"
            aria-label="Voltar à tela inicial"
          >
            <ArrowLeft size={15} strokeWidth={2.2} />
            <span>Voltar</span>
          </button>
        )}

        <div className="brand">
          <span className={`dot${statusMode !== 'idle' ? ` ${statusMode}` : ''}`} />
          <div>
            <span className="brand-title">Air Strings</span>
            <p>{statusText}</p>
          </div>
        </div>
      </div>

      <div className="metrics">
        <div className="metric">
          <span className="label">Rastreio</span>
          <span className="value">{inferenceMs}</span>
        </div>
        <div className="metric">
          <span className="label">Cordas</span>
          <span className="value">{stringCount}</span>
        </div>
        <div className="metric">
          <span className="label">Nota</span>
          <span className="value">{lastNote}</span>
        </div>
      </div>
    </header>
  );
}
