import React from 'react';
import {
  Camera,
  Guitar,
  Lock,
  Maximize2,
  Settings,
  Sparkles,
  Trash2,
  Undo2,
  Unlock,
} from 'lucide-react';
import { GUITAR_CHORDS } from '../audio/scale.js';

const CHORD_LIST = Object.values(GUITAR_CHORDS);

export default function HudBottom({
  cameraActive,
  hasGuitar,
  currentChordId,
  playLockMode,
  settingsOpen,
  mouseMode,
  onStartCamera,
  onCreateGuitar,
  onCreateHarp,
  onSelectChord,
  onTogglePlayLock,
  onUndo,
  onClear,
  onToggleSettings,
  onToggleFullscreen,
}) {
  const hint = mouseMode
    ? playLockMode
      ? 'Modo Mouse (Só Tocar): passe o cursor sobre as cordas • Clique em 🔒 ou tecla L para desenhar novas cordas'
      : 'Modo Mouse: arraste para criar corda • passe o cursor para tocar'
    : playLockMode
      ? 'Modo Só Tocar ativo: faça batidas livres sem risco de criar linhas • Clique em 🔒 ou tecla L para destravar'
      : 'Segure a pinça (~0,2s) para criar corda • Use 🔒 Só Tocar para batidas rápidas sem linhas acidentais';

  return (
    <footer className="hud-bottom">
      {hasGuitar && (
        <div className="chord-bar" role="group" aria-label="Acordes da Guitarra">
          <span className="chord-bar-label">Acorde:</span>
          {CHORD_LIST.map((chord) => (
            <button
              key={chord.id}
              type="button"
              className={`btn btn-chord${currentChordId === chord.id ? ' btn-primary' : ''}`}
              onClick={() => onSelectChord(chord.id)}
            >
              {chord.label}
            </button>
          ))}
        </div>
      )}

      <div className="controls">
        <button
          type="button"
          className="btn btn-primary"
          onClick={onStartCamera}
        >
          <Camera size={14} />
          {cameraActive ? 'Câmera ON' : 'Câmera'}
        </button>

        <button type="button" className="btn" onClick={onCreateGuitar}>
          <Guitar size={14} />
          Guitarra (6)
        </button>

        <button type="button" className="btn" onClick={onCreateHarp}>
          <Sparkles size={14} />
          Harpa (6)
        </button>

        <button
          type="button"
          className={`btn${playLockMode ? ' btn-locked' : ''}`}
          title="Travar criação de cordas para tocar sem riscos (L)"
          onClick={onTogglePlayLock}
        >
          {playLockMode ? <Lock size={14} /> : <Unlock size={14} />}
          {playLockMode ? 'Só Tocar' : 'Criar + Tocar'}
        </button>

        <button type="button" className="btn" title="Desfazer (Z)" onClick={onUndo}>
          <Undo2 size={14} />
          Desfazer
        </button>

        <button type="button" className="btn btn-danger" title="Limpar (C)" onClick={onClear}>
          <Trash2 size={14} />
          Limpar
        </button>

        <button
          type="button"
          className={`btn${settingsOpen ? ' btn-primary' : ''}`}
          title="Ajustes de timbre, amp e câmera"
          onClick={onToggleSettings}
        >
          <Settings size={14} />
          Ajustes
        </button>

        <button
          type="button"
          className="btn btn-icon"
          title="Tela cheia"
          aria-label="Tela cheia"
          onClick={onToggleFullscreen}
        >
          <Maximize2 size={14} />
        </button>
      </div>

      <div className="hint">{hint}</div>
    </footer>
  );
}
