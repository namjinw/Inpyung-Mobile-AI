// [F3][F4][F10] Claude Code와 Git 설치. 이미 설치된 claude가 있으면 그대로 쓰고, 없을 때만 앱 폴더(data)에 받는다.
// 공식 설치 스크립트의 마지막 단계(claude install)는 홈 폴더를 건드리므로 쓰지 않고, 바이너리만 받아서 직접 배치한다.
const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFile } = require('child_process')
const { dirs, useClaude } = require('./paths.cjs')
const { fetchText, sha256File, download } = require('./net.cjs')
const { buildEnv } = require('./env.cjs')
const { log } = require('./log.cjs')

const BASE = 'https://downloads.claude.ai/claude-code-releases'
const mb = (n) => (n / 1024 / 1024).toFixed(0)

// 최신 버전과 공식 체크섬 조회 (다운로드는 하지 않음)
async function resolveClaude() {
  const ver = (await fetchText(`${BASE}/latest`)).trim()
  if (!/^\d+\.\d+\.\d+/.test(ver)) throw new Error('최신 버전 정보를 받지 못했어요. 인터넷 연결이나 지역 제한을 확인해 주세요.')
  const platform = process.arch === 'arm64' ? 'win32-arm64' : 'win32-x64'
  const manifest = JSON.parse(await fetchText(`${BASE}/${ver}/manifest.json`))
  const sum = manifest.platforms && manifest.platforms[platform] && manifest.platforms[platform].checksum
  if (!sum) throw new Error('이 PC에 맞는 설치 파일 정보를 찾지 못했어요.')
  return { ver, platform, sum, url: `${BASE}/${ver}/${platform}/claude.exe` }
}

const run = (file, args, env, ms = 20000) =>
  new Promise((resolve, reject) => execFile(file, args, { env, timeout: ms, windowsHide: true }, (e, out) => (e ? reject(e) : resolve(String(out).trim()))))

// PC에 이미 설치된 claude.exe 찾기 (PATH, 공식 설치 위치). .cmd 같은 래퍼는 쓰지 않는다.
async function findExistingClaude() {
  const found = await new Promise((resolve) => execFile('where.exe', ['claude'], { windowsHide: true, timeout: 8000 }, (_e, out) => resolve(String(out || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean))))
  const cands = [...found, path.join(os.homedir(), '.local', 'bin', 'claude.exe')].filter((p) => /\.exe$/i.test(p) && fs.existsSync(p))
  for (const p of cands) {
    const version = await run(p, ['--version'], buildEnv(null)).catch(() => null)
    if (version) return { path: p, version }
  }
  return null
}

// onP(퍼센트, 메시지)
async function claude(cfg, onP) {
  onP(5, '이미 설치된 Claude Code가 있는지 찾는 중…')
  const existing = await findExistingClaude()
  if (existing) {
    useClaude(existing.path)
    log(`이미 설치된 Claude Code를 그대로 사용해요: ${existing.path} (${existing.version})`)
    return { version: `${existing.version} (기존 설치 사용)`, reused: true }
  }
  const r = await resolveClaude()
  const target = path.join(dirs.bin, 'claude.exe')
  // 이미 받은 파일이 최신이면 다시 내려받거나 덮어쓰지 않는다.
  if (fs.existsSync(target) && (await sha256File(target)) === r.sum) {
    useClaude(target)
    log(`Claude Code ${r.ver}이(가) 이미 설치돼 있어요.`)
    return { version: `Claude Code ${r.ver} (이미 최신)`, reused: true }
  }
  log(`Claude Code ${r.ver} (${r.platform}) 설치를 시작해요.`)
  const cached = path.join(dirs.CACHE, `claude-${r.ver}-${r.platform}.exe`)

  let hit = false
  if (cfg.useCache && fs.existsSync(cached)) {
    onP(5, '저장해 둔 설치 파일을 확인하는 중…')
    hit = (await sha256File(cached)) === r.sum
    if (!hit) fs.rmSync(cached, { force: true })
  }
  if (hit) log('저장해 둔 설치 파일을 사용해요.')
  else await download(r.url, cached, { sha256: r.sum, onProgress: (g, t) => onP(t ? Math.round((g / t) * 90) : 0, `${mb(g)} / ${t ? mb(t) : '?'} MB 내려받는 중…`) })

  fs.mkdirSync(dirs.bin, { recursive: true })
  const had = fs.existsSync(target)
  try {
    fs.copyFileSync(cached, target)
  } catch (e) {
    // Claude Code 창이 켜져 있으면 Windows가 실행 파일을 잠근다. 있던 버전을 그대로 쓰고 설정 받기는 계속한다.
    if (!had || !['EBUSY', 'EPERM', 'EACCES'].includes(e.code)) throw new Error(`Claude Code를 설치하지 못했어요. 열려 있는 Claude Code 창을 닫고 다시 시도해 주세요. (${e.code || e.message})`)
    useClaude(target)
    const old = await run(target, ['--version'], buildEnv(null)).catch(() => '')
    log('Claude Code 창이 켜져 있어서 프로그램 업데이트는 건너뛰었어요. 창을 모두 닫고 [설정 다시 받기]를 누르면 업데이트돼요.')
    if (!cfg.useCache) fs.rmSync(cached, { force: true })
    return { version: `${old || '설치된 버전'} (실행 중이라 업데이트 건너뜀)`, reused: true }
  }
  useClaude(target)
  if (!cfg.useCache) fs.rmSync(cached, { force: true })

  onP(95, '설치된 파일을 확인하는 중…')
  const version = await run(dirs.claudeExe, ['--version'], buildEnv(null)).catch(() => {
    throw new Error('설치한 Claude Code가 실행되지 않아요. 백신이 막았는지 확인한 뒤 다시 시도해 주세요.')
  })
  log(`설치 확인: ${version}`)
  return { version }
}

// 시스템에 Git이 있으면 그걸 쓰고, 없으면 휴대용 Git을 전용 폴더에 푼다.
function findSystemBash() {
  const cands = ['C:\\Program Files\\Git\\bin\\bash.exe', 'C:\\Program Files (x86)\\Git\\bin\\bash.exe', path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Git', 'bin', 'bash.exe')]
  return cands.find((p) => fs.existsSync(p)) || null
}

async function git(cfg, onP) {
  const sys = findSystemBash()
  if (sys) {
    log(`시스템에 설치된 Git을 사용해요: ${sys}`)
    const exe = path.join(path.dirname(path.dirname(sys)), 'cmd', 'git.exe')
    return { mode: 'system', bashPath: sys, gitExe: fs.existsSync(exe) ? exe : 'git' } // PATH에 없는 위치일 수 있어서 경로를 직접 알려준다.
  }
  const file = path.join(dirs.CACHE, cfg.gitFile)
  let hit = false
  if (fs.existsSync(file)) hit = (await sha256File(file)) === cfg.gitSha256.toLowerCase()
  if (!hit) {
    fs.rmSync(file, { force: true })
    await download(`https://github.com/git-for-windows/git/releases/download/${cfg.gitTag}/${cfg.gitFile}`, file, {
      sha256: cfg.gitSha256,
      onProgress: (g, t) => onP(t ? Math.round((g / t) * 70) : 0, `${mb(g)} / ${t ? mb(t) : '?'} MB 내려받는 중…`),
    })
  }
  onP(75, '휴대용 Git을 푸는 중…')
  fs.mkdirSync(dirs.git, { recursive: true })
  await run(file, ['-y', `-o${dirs.git}`], process.env, 300000).catch(() => {
    throw new Error('휴대용 Git을 풀지 못했어요. 디스크 여유 공간을 확인한 뒤 다시 시도해 주세요.')
  })
  const bash = path.join(dirs.git, 'bin', 'bash.exe')
  if (!fs.existsSync(bash)) throw new Error('휴대용 Git에서 bash를 찾지 못했어요. 다시 시도해 주세요.')
  const exe = path.join(dirs.git, 'cmd', 'git.exe')
  if (!fs.existsSync(exe)) throw new Error('휴대용 Git에서 git 실행 파일을 찾지 못했어요. 다시 시도해 주세요.')
  log(`휴대용 Git 준비 완료: ${bash}`)
  return { mode: 'portable', bashPath: bash, gitExe: exe }
}

module.exports = { resolveClaude, claude, git, findSystemBash }
