const sections = [
  {
    title: 'Development (开发启动)',
    items: [
      ['npm run dev:local', 'Start pure-Go backend (127.0.0.1:8787) + Vite UI (127.0.0.1:5173)'],
      ['npm run dev:studio', 'Start Vite frontend only and open /studio.html'],
      ['npm run history:service', 'Run Node compatibility history/session service'],
      ['npm run auth:create-admin', 'Bootstrap an initial admin account for standalone SQLite auth']
    ]
  },
  {
    title: 'Fast Verification (日常快速校验，无需浏览器)',
    items: [
      ['npm test', 'Run frontend unit tests (alias of check:unit)'],
      ['npm run check:fast', 'Run build, subpath asset check, AST/i18n/CSS/UI/contracts & unit tests'],
      ['npm run check:docker', 'Validate Compose config, hardening flags & Nginx security headers'],
      ['npm run smoke:docker', 'Build and probe Docker runtime endpoints end-to-end'],
      ['npm run check:desktop:go', 'Run Go vet & unit tests for apps/desktop-go'],
      ['cd apps/server-go && go test -count=1 ./...', 'Run Go vet & unit tests for all apps/server-go packages']
    ]
  },
  {
    title: 'Full & Release Gates (完整浏览器冒烟与发版打包)',
    items: [
      ['npm run check:local', 'Run complete static checks + Playwright browser/persistence smoke suite'],
      ['npm run audit:readiness', 'Run Go tests + full release readiness checks'],
      ['npm run package:desktop:go', 'Build Windows Desktop Go zip & Linux amd64/arm64 server tarballs'],
      ['npm run package:release', 'Build static core & service update zip archives with verification'],
      ['npm run package:lite', 'Build gateway-only Lite release tarball (without admin.html)']
    ]
  },
  {
    title: 'Operations (运维备份与升级)',
    items: [
      ['npm run ops:backup', 'Export JSON backup from /studio-api/backup (requires STUDIO_BACKUP_TOKEN)'],
      ['npm run ops:backup:quickstart', 'Backup quickstart Compose deployment (--quickstart)'],
      ['npm run ops:restore -- <file>', 'Restore JSON backup cleanly to /studio-api/backup/restore'],
      ['npm run ops:restore:quickstart -- <file>', 'Restore quickstart Compose deployment (--quickstart)'],
      ['npm run ops:self-check', 'Check /studio/ & /studio-api/health HTTP availability'],
      ['npm run ops:self-check:quickstart', 'Check quickstart Compose deployment health (--quickstart)'],
      ['npm run ops:upgrade', 'Backup, pull upstream base images, rebuild & verify deployment'],
      ['npm run ops:upgrade:quickstart', 'Backup, pull, rebuild & verify quickstart deployment']
    ]
  }
];

console.log('\nImage Agent Studio — Command Cheat Sheet\n');
for (const section of sections) {
  console.log(`## ${section.title}`);
  for (const [cmd, desc] of section.items) {
    console.log(`  ${cmd.padEnd(32)} ${desc}`);
  }
  console.log('');
}
