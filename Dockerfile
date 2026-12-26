FROM node:22.23.2-alpine
WORKDIR /app
COPY --chown=node:node tools/ ./tools/
COPY --chown=node:node docs/PLAYER_PROMPT_EN.md docs/PLAYER_PROMPT_JA.md docs/GUIDE_EN.md docs/GUIDE_JA.md ./docs/
USER node
ENV NODE_ENV=production
CMD ["node", "tools/play.mjs"]
