# Pre-built assets are copied from the monorepo dist output (run `npx nx build unified-workspace-app` first)
FROM nginxinc/nginx-unprivileged:alpine
COPY dist/apps/unified-workspace-app/ /usr/share/nginx/html/
COPY nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 8080
CMD ["nginx", "-g", "daemon off;"]
