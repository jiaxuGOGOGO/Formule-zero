# Q18 Changelog

## 2026-12-11 — monorepo migration
- 26f87da: init monorepo (empty commit, HEAD for subtree)
- 42c24f1: Add 'html/' from commit c3d7e21 (HTML r13-feel branch, full history)
- 643f4b4: Add 'unity/Q18_Unity/' from commit 254bab5 (Unity master branch, full history)
- b19ceb1: .gitattributes + LFS rules + line-ending renormalize
- c3d7e21: HTML migrate preparation (STATE.md, CHANGELOG.md, baseline snapshot)
- 254bab5: Unity migrate preparation (STATE.md, CHANGELOG.md, Unity baseline)
- migrate-2026-12-10: tag alias (actual migration date was 2026-12-11 Asia/Shanghai; tag name reflects the session start date, not the commit date)

## 2026-12-10 — migrate preparation
- Path migration: from BaiduNetdiskDownload to D:\Q18 (monorepo subtree)
- Engine stays at 2022.3.61f1 (Hub cannot install newer patch; 72f1 rejected by Hub CLI)
