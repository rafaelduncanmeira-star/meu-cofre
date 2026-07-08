#!/bin/bash
# Dê dois cliques neste arquivo para abrir o Meu Cofre no navegador.
cd "$(dirname "$0")" || exit 1
PORT=8000
echo "🔐 Abrindo o Meu Cofre em http://localhost:$PORT ..."
echo "   (feche esta janela do Terminal para desligar o app)"
# abre o navegador após 1s
( sleep 1; open "http://localhost:$PORT" ) &
# sobe o servidor (Ctrl+C ou fechar a janela encerra)
python3 -m http.server "$PORT"
