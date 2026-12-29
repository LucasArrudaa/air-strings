# Air Strings — Harpa no Ar

Instrumento musical interativo no navegador inspirado em cordas flutuantes controladas pelas mãos:

1. **Rastreamento**: Google MediaPipe Hand Landmarker (`@mediapipe/tasks-vision`), 21 pontos por mão (~11 ms/quadro em GPU).
2. **Criação de cordas**: Pinça com ambas as mãos (polegar + indicador) estica uma corda; soltar fixa a corda no ar.
3. **Afinação pelo comprimento**: Mais longa = mais grave. 24 notas da escala de 5 notas **C, D, E♭, G, A♭** (Hirajoshi, de C2 até G6) em mapeamento logarítmico.
4. **Dedilhado**: Qualquer ponta de dedo cruzando a corda toca a nota; a velocidade do dedo controla **volume** e **brilho**.
5. **Som sem samples**: Síntese física **Karplus-Strong (1983)** + reverb algorítmico em Web Audio API.
6. **Gráficos**: Canvas 2D com vibração harmônica das cordas, partículas luminosas e esqueleto das mãos.

## Como rodar localmente

Por usar `ES Modules` e `getUserMedia` (webcam), sirva a pasta via HTTP local (`localhost` libera acesso à câmera):

```bash
cd air-strings
npx serve .
# ou
python3 -m http.server 8080
```

Depois abra `http://localhost:8080` no navegador.
