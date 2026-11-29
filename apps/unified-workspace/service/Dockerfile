# Pre-built output is copied from the monorepo dist (run `npx nx build unified-workspace-service` first)
FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY dist/apps/unified-workspace-service/ .
EXPOSE 3000
CMD ["node", "main.js"]
