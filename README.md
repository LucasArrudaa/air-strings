# Air Strings

Instrumento musical interativo de **cordas no ar** rodando 100% no navegador — controlado pelas suas mãos via webcam, sem nenhuma amostra de áudio pré-gravada.

### Testar ao vivo
👉 **[Abrir Air Strings no navegador](https://lucasarrudaa.github.io/air-strings/)** *(funciona no computador e no celular com câmera, ou no modo Mouse/Toque)*

---

## Como funciona

1. **Rastreamento suave das mãos:** [MediaPipe Hand Landmarker](https://developers.google.com/mediapipe/solutions/vision/hand_landmarker) do Google (`@mediapipe/tasks-vision`), rastreando **20 pontos ativos por mão** (todas as 4 articulações de cada dedo) com **Filtro One-Euro adaptativo** (zero tremor quando parada, zero atraso em movimentos rápidos).
2. **Criar, reafinar e fazer Slide ao vivo:**
   - Faça **pinça com 1 ou 2 mãos** para esticar uma corda — ou faça pinça perto da ponta de uma corda já fixa para **mover e reafinar**.
   - **Toque com a outra mão enquanto ainda segura** e aumente/diminua o comprimento para fazer **Pitch Bend / Slide ao vivo** (contínuo estilo violino/berimbau ou em degraus da escala!).
   - **Solte a pinça** para fixar a corda no ar.
3. **4 Escalas de 24 notas:** *Hirajoshi* (`C, D, E♭, G, A♭`), *Pentatônica Maior*, *Pentatônica Menor* e *Lídia Espacial* — mapeamento logarítmico (`mais longa = mais grave`).
4. **4 Timbres Karplus-Strong (1983) sem samples:** *Harpa Cristalina*, *Violão Nylon*, *Koto / Metálico* e *Baixo Profundo*, gerados 100% na **Web Audio API** com delay fracionário (all-pass), comb filter na posição do toque, pan estéreo, reverb sintético e desbloqueio automático de áudio no celular/iPhone.
5. **Gráficos cinematográficos em Canvas 2D:** cordas neon em 3 camadas com **efeito elástico pré-dedilhado**, vibração multi-harmônica, **anéis de energia** no ponto do impacto, **régua visual de afinação** e modo **Fundo Preto** opcional (MediaPipe `ImageSegmenter`).
6. **UI limpa para celular:** barra inferior compacta com painel recolhível **⚙️ Ajustes**, troca de câmera (**Frontal / Traseira**) e botão **Tela Cheia**.

---

## Controles e atalhos

| Controle | Ação |
| --- | --- |
| **Pinça com 1 ou 2 mãos** | Estica uma nova corda ou pega a ponta de uma corda pronta para reafinar |
| **Tocar enquanto segura** | Dedilha a corda viva; esticar/encurtar aplica **Slide / Pitch Bend** em tempo real |
| **Soltar a pinça** | Fixa a corda no ar |
| **Cruzar com os dedos** | Toca a corda (20 pontos/mão; velocidade = volume + brilho) |
| **⚙️ Ajustes** | Escolhe **Timbre**, **Escala**, modo de **Slide**, **Fundo Preto**, **Modo Mouse**, **Câmera Frontal/Traseira**, opacidade do vídeo e reverb |
| **Harpa (6)** | Cria 6 cordas prontas para tocar imediatamente |
| **Tecla `Z` / Desfazer** | Remove a última corda |
| **Tecla `C` / Limpar** | Remove todas as cordas |
| **⛶ Tela Cheia** | Alterna modo tela cheia |

---

## Estrutura do projeto

```text
air-strings/
├── index.html          # Interface responsiva, painel recolhível de ajustes e canvas 2D
├── style.css           # Estilização mobile-first e controles flutuantes
├── main.js             # Loop principal, física elástica, slide ao vivo, reafinação e controles
├── handTracker.js      # MediaPipe Hand Landmarker (20 pts/mão) + Filtro One-Euro + câmera frontal/traseira
├── personSegmenter.js  # Recorte opcional de pessoa sobre fundo preto (MediaPipe Selfie Segmenter)
├── scale.js            # 4 escalas de 24 notas + mapeamento logarítmico contínuo para slide
└── karplusStrong.js    # Síntese física Karplus-Strong (1983), 4 timbres, pitch bend e unlock mobile/iOS
```

---

## Rodar localmente

Não há etapa de build — o projeto usa ES Modules nativos. Basta servir a pasta por HTTP local:

```bash
git clone https://github.com/LucasArrudaa/air-strings.git
cd air-strings
npx serve .
# ou: python3 -m http.server 8080
```

---

## Privacidade

Todo o processamento de visão computacional (MediaPipe) e síntese de áudio roda **100% localmente no seu navegador** via WebAssembly/WebGL e Web Audio API. Nenhum vídeo, imagem ou áudio sai do seu dispositivo.
