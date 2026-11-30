// 앱 자동 업데이트: 켤 때 GitHub 릴리스에 새 버전이 있는지 보고, 있으면 뒤에서 내려받은 뒤 물어보고 설치한다.
// (설치 파일로 설치한 앱에서만 동작한다. 개발 실행과 폴더 버전(npm run pack)은 건너뛴다.)
// 코드 서명이 없어서, 받은 파일의 안전은 GitHub 저장소 계정의 보안에 달려 있다.
const fs = require('fs')
const path = require('path')
const { app, dialog } = require('electron')
const { log } = require('./log.cjs')

// CLAUDE_CONTEST_ROOT는 테스트 전용. 이때는 확인과 내려받기만 하고, 창을 띄우거나 설치하지 않는다.
const TEST = !!process.env.CLAUDE_CONTEST_ROOT

// isBusy(): 설치 단계가 진행 중이면 true (그동안에는 다시 시작을 묻지 않는다)
function start(getWindow, isBusy) {
  if (!app.isPackaged || !fs.existsSync(path.join(process.resourcesPath, 'app-update.yml'))) return
  let updater
  try {
    updater = require('electron-updater').autoUpdater
  } catch (e) {
    return log(`자동 업데이트를 쓸 수 없어요. (${e.message})`)
  }
  updater.autoDownload = true
  updater.autoInstallOnAppQuit = !TEST // "나중에"를 골라도 앱을 끌 때 설치한다.
  updater.logger = null
  updater.on('update-available', (info) => log(`새 버전 ${info.version}을 내려받는 중이에요.`))
  updater.on('update-not-available', () => log('앱이 최신 버전이에요.'))
  updater.on('error', (e) => log(`업데이트를 확인하지 못했어요. 앱은 그대로 쓸 수 있어요. (${String(e.message).split('\n')[0].slice(0, 120)})`))
  updater.on('update-downloaded', (info) => {
    log(`새 버전 ${info.version}을 내려받았어요.`)
    if (!TEST) ask(updater, info.version, getWindow, isBusy)
  })
  updater.checkForUpdates().catch(() => {}) // 오류 안내는 위의 'error'에서 한다.
}

async function ask(updater, version, getWindow, isBusy) {
  if (isBusy()) return setTimeout(() => ask(updater, version, getWindow, isBusy), 10000)
  const win = getWindow()
  if (!win || win.isDestroyed()) return
  const r = await dialog.showMessageBox(win, {
    type: 'info',
    title: '업데이트',
    message: `새 버전 ${version}이(가) 준비됐어요.`,
    detail: '지금 다시 시작하면 설치돼요. 로그인과 대화 기록은 그대로예요.\n"나중에"를 고르면 앱을 끌 때 설치돼요.',
    buttons: ['지금 다시 시작', '나중에'],
    defaultId: 0,
    cancelId: 1,
  })
  if (r.response === 0) updater.quitAndInstall(true, true) // 조용히 설치하고 다시 켠다.
}

module.exports = { start }
