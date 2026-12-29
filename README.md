# Air Strings

Instrumento musical interativo de **cordas no ar** rodando 100% no navegador — controlado pelas suas mãos via webcam, sem nenhuma amostra de áudio pré-gravada.

### Testar ao vivo
👉 **[Abrir Air Strings no navegador](https://lucasarrudaa.github.io/air-strings/)** *(requer webcam ou use o modo Mouse/Toque)*

---

## Como funciona

1. **Rastreamento das mãos:** [MediaPipe Hand Landmarker](https://developers.google.com/mediapipe/solutions/vision/hand_landmarker) do Google (`@mediapipe/tasks-vision`), rastreando **20 pontos ativos por mão** (todas as 4 articulações de cada dedo) em tempo real (~11 ms/quadro em GPU).
2. **Criar e tocar cordas no ar:** faça **pinça com 1 mão** (ancora o início e estica a corda) ou **com as 2 mãos** — você pode **tocar a corda ao vivo com a outra mão enquanto ainda segura** e muda a nota pelo comprimento, ou **soltar** para fixar a corda no ar.
3. **Afinação pelo comprimento:** quanto mais longa a corda, mais grave a nota — mapeamento logarítmico sobre **24 notas** da escala pentatônica menor japonesa (**C, D, E♭, G, A♭**, de `C2` até `G6`).
4. **Dedilhado expressivo:** cruze qualquer corda com os dedos para tocar. A **velocidade do movimento** controla tanto o **volume** quanto o **brilho** (filtro harmônico) do som.
5. **Som 100% sintetizado (sem samples):** cada corda é gerada em tempo real com o algoritmo físico **Karplus-Strong (1983)** na **Web Audio API**, com delay fracionário (all-pass), posição do toque (comb filter), pan estéreo e reverb algorítmico sintético.
6. **Gráficos em Canvas 2D:** cordas neon grossas e vibrantes com vibração multi-harmônica, partículas luminosas no ponto do toque e opção de **Fundo Preto** com recorte de pessoa em tempo real (MediaPipe `ImageSegmenter`).

---

## Controles e atalhos

| Controle | Ação |
| --- | --- |
| **Pinça com 1 mão** | Ancora uma ponta no ar e estica a corda; toque com a outra mão enquanto segura! |
| **Pinça com 2 mãos** | Estica uma corda entre as duas pinças (soltar 1 mão ancora aquela ponta) |
| **Soltar a pinça** | Fixa a corda no ar |
| **Cruzar a corda com os dedos** | Toca a nota (20 pontos/mão; velocidade = volume + brilho) |
| **Modo Mouse: ON** | Clique e arraste para criar cordas; passe o cursor para dedilhar |
| **Criar Harpa (6)** | Cria 6 cordas prontas para começar a tocar imediatamente |
| **Fundo Preto: ON/OFF** | Alterna entre câmera normal e recorte da pessoa sobre fundo preto |
| **Tecla `Z` / Desfazer** | Remove a última corda criada |
| **Tecla `C` / Limpar** | Remove todas as cordas |
| **Sliders Vídeo / Reverb** | Ajusta a opacidade da câmera e a intensidade do reverb espacial |

---

## Estrutura do projeto

```text
air-strings/
├── index.html          # Interface, vídeo da webcam e canvas 2D
├── style.css           # Estilização do HUD e controles
├── main.js             # Loop principal, física visual, interseção de dedos e controles
├── handTracker.js      # Wrapper do MediaPipe Hand Landmarker (21 pontos + histerese de pinça)
├── personSegmenter.js  # Recorte opcional de pessoa sobre fundo preto (MediaPipe Selfie Segmenter)
├── scale.js            # Escala Hirajoshi de 24 notas (C, D, E♭, G, A♭) e paleta neon
└── karplusStrong.js    # Síntese física Karplus-Strong (1983) pura em Web Audio API
```

---

## Rodar localmente

Não há etapa de build — o projeto usa ES Modules nativos. Basta servir a pasta por HTTP local (o navegador exige `localhost` ou `https://` para liberar a webcam):

```bash
git clone https://github.com/LucasArrudaa/air-strings.git
cd air-strings
npx serve .
# ou: python3 -m http.server 8080
```

Depois abra o endereço local exibido no terminal.

---

## Privacidade

Todo o processamento de visão computacional (MediaPipe) e síntese de áudio roda **100% localmente no seu navegador** via WebAssembly/WebGL e Web Audio API. Nenhum vídeo, imagem ou áudio sai do seu dispositivo.
