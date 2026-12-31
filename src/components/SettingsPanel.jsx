import React from 'react';
import { X } from 'lucide-react';

export default function SettingsPanel({
  open,
  onClose,
  timbreId,
  onTimbreChange,
  ampDrive,
  onAmpDriveChange,
  ampTone,
  onAmpToneChange,
  reverbMix,
  onReverbChange,
  scaleId,
  onScaleChange,
  slideMode,
  onSlideModeChange,
  cameras,
  selectedDeviceId,
  onCameraDeviceChange,
  cameraQuality,
  onCameraQualityChange,
  cameraResLabel,
  enhanceVideo,
  onToggleEnhanceVideo,
  blackBgMode,
  onToggleBlackBg,
  mouseMode,
  onToggleMouseMode,
  facingMode,
  onFlipCamera,
  videoOpacity,
  onVideoOpacityChange,
}) {
  if (!open) return null;

  return (
    <aside className="settings-panel" aria-label="Ajustes do instrumento">
      <div className="settings-header">
        <strong>Ajustes</strong>
        <button
          type="button"
          className="btn btn-icon"
          title="Fechar"
          aria-label="Fechar ajustes"
          onClick={onClose}
        >
          <X size={14} />
        </button>
      </div>

      <div className="settings-grid">
        <label className="field">
          <span>Instrumento / Timbre</span>
          <select value={timbreId} onChange={(e) => onTimbreChange(e.target.value)}>
            <optgroup label="🎸 Sons Reais (Samples Gravados)">
              <option value="electric_clean">Guitarra Limpa (Real)</option>
              <option value="electric_overdrive">Guitarra Overdrive / Rock (Real)</option>
              <option value="electric_distortion">Guitarra Distorção / Metal (Real)</option>
              <option value="acoustic_steel">Violão Aço (Real)</option>
              <option value="acoustic_nylon">Violão Nylon (Real)</option>
            </optgroup>
            <optgroup label="✨ Síntese Física (Offline)">
              <option value="harp">Harpa Cristalina (Sintética)</option>
              <option value="nylon">Violão Nylon (Sintético)</option>
              <option value="koto">Koto / Metálico (Sintético)</option>
              <option value="bass">Baixo Profundo (Sintético)</option>
            </optgroup>
          </select>
        </label>

        <label className="slider-row">
          <span>Drive / Distorção</span>
          <input
            type="range"
            min="0"
            max="100"
            value={ampDrive}
            onChange={(e) => onAmpDriveChange(Number(e.target.value))}
          />
        </label>

        <label className="slider-row">
          <span>Tone / Brilho</span>
          <input
            type="range"
            min="0"
            max="100"
            value={ampTone}
            onChange={(e) => onAmpToneChange(Number(e.target.value))}
          />
        </label>

        <label className="slider-row">
          <span>Reverb Espacial</span>
          <input
            type="range"
            min="0"
            max="80"
            value={reverbMix}
            onChange={(e) => onReverbChange(Number(e.target.value))}
          />
        </label>

        <div className="settings-divider" />

        <label className="field">
          <span>Escala (cordas livres)</span>
          <select value={scaleId} onChange={(e) => onScaleChange(e.target.value)}>
            <option value="hirajoshi">Hirajoshi (C D E♭ G A♭)</option>
            <option value="pentatonic_major">Pentatônica Maior</option>
            <option value="pentatonic_minor">Pentatônica Menor</option>
            <option value="lydian">Lídia Espacial</option>
          </select>
        </label>

        <label className="field">
          <span>Slide ao vivo (enquanto segura)</span>
          <select value={slideMode} onChange={(e) => onSlideModeChange(e.target.value)}>
            <option value="continuous">Contínuo (Violino / Berimbau)</option>
            <option value="scale">Degraus da Escala</option>
          </select>
        </label>

        <div className="settings-divider" />

        <label className="field">
          <span>Dispositivo de Câmera</span>
          <select
            value={selectedDeviceId}
            onChange={(e) => onCameraDeviceChange(e.target.value)}
          >
            {cameras.length === 0 ? (
              <option value="">Padrão do sistema</option>
            ) : (
              cameras.map((cam, idx) => (
                <option key={cam.deviceId || idx} value={cam.deviceId}>
                  {cam.label || `Câmera ${idx + 1}`}
                </option>
              ))
            )}
          </select>
        </label>

        <label className="field">
          <span>
            Qualidade do Vídeo{' '}
            {cameraResLabel && <span className="res-badge">{cameraResLabel}</span>}
          </span>
          <select
            value={cameraQuality}
            onChange={(e) => onCameraQualityChange(e.target.value)}
          >
            <option value="1080p">Full HD (1080p · Melhor nitidez)</option>
            <option value="720p">HD (720p · Mais FPS)</option>
          </select>
        </label>

        <div className="settings-toggles">
          <button
            type="button"
            className={`btn${enhanceVideo ? ' btn-primary' : ''}`}
            onClick={onToggleEnhanceVideo}
          >
            Melhorar Imagem: {enhanceVideo ? 'ON' : 'OFF'}
          </button>
          <button
            type="button"
            className={`btn${blackBgMode ? ' btn-primary' : ''}`}
            onClick={onToggleBlackBg}
          >
            Fundo Preto: {blackBgMode ? 'ON' : 'OFF'}
          </button>
          <button
            type="button"
            className={`btn${mouseMode ? ' btn-primary' : ''}`}
            onClick={onToggleMouseMode}
          >
            Modo Mouse: {mouseMode ? 'ON' : 'OFF'}
          </button>
          <button type="button" className="btn" onClick={onFlipCamera}>
            Câmera: {facingMode === 'user' ? 'Frontal' : 'Traseira'}
          </button>
        </div>

        <label className="slider-row">
          <span>Opacidade Vídeo</span>
          <input
            type="range"
            min="0"
            max="100"
            value={videoOpacity}
            onChange={(e) => onVideoOpacityChange(Number(e.target.value))}
          />
        </label>
      </div>
    </aside>
  );
}
