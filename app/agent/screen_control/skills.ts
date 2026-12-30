/**
 * What a person who knows a computer does without thinking (P026 SCN-16). A
 * model gets the skill of the device's system at the start, and the skill of a
 * program when its window is in front, each once. Short on purpose: every
 * line is read again with every step.
 */
interface Skill {
  readonly name: string
  /** Matched on the system at the start, or on the window in front. */
  readonly when: RegExp
  readonly text: string
}

const SYSTEMS: readonly Skill[] = [
  {
    name: 'macOS',
    when: /mac ?os|darwin/i,
    text: `- Shortcuts use meta (Command): meta+c, meta+v, meta+s, meta+w closes a window, meta+q quits, meta+tab changes program.
- meta+space opens Spotlight: type a name, then enter.
- The menus of the program in front are at the top of the screen, not in its window.`,
  },
  {
    name: 'Windows',
    when: /windows/i,
    text: `- meta opens the Start menu: type a name, then enter. meta+e opens the files, meta+d shows the desktop.
- alt+tab changes window, alt+f4 closes it, meta+up makes it fill the screen.
- The taskbar is at the bottom. A window that asks for administrator rights can not be used: tell the user.`,
  },
  {
    name: 'Linux',
    when: /./,
    text: `- meta opens the menu of programs on most desktops, Deepin included: type a name, then enter.
- alt+tab changes window, alt+f4 closes it, meta+up makes it fill the screen, meta+d shows the desktop.
- In a terminal, copy and paste are ctrl+shift+c and ctrl+shift+v.
- An icon in the dock or the taskbar has no name on it: move the mouse over it and read the name before you click.`,
  },
]

const PROGRAMS: readonly Skill[] = [
  {
    name: 'VS Code',
    when: /visual studio code|\bvscode\b|\bcode - oss\b|vscodium|cursor$|antigravity/i,
    text: `- ctrl+p opens a file by its name. ctrl+shift+p opens the list of all commands: type a part of the name, then enter.
- ctrl+k then ctrl+o opens a folder. ctrl+n is a new file, ctrl+s saves, ctrl+shift+f searches in all files.
- ctrl+\` shows its terminal. ctrl+g goes to a line. escape closes a list or a small window.
- A question about trusting the authors of a folder is for the user: need_user.`,
  },
  {
    name: 'web browser',
    when: /chrome|chromium|firefox|\bedge\b|\bbrave\b|\bopera\b|safari|vivaldi|browser/i,
    text: `- ctrl+l goes to the address bar: type an address or words to search, then enter. Do not look for the bar with the mouse.
- ctrl+t is a new tab, ctrl+w closes one, ctrl+tab goes to the next. alt+left goes back, ctrl+r loads again.
- ctrl+f finds a word on the page: faster than scrolling. page_down moves by a screen.
- Close a cookie banner with the choice that refuses. A page may still be loading: wait 2 seconds and look.`,
  },
  {
    name: 'files',
    when: /file manager|dde-file-manager|nautilus|dolphin|thunar|nemo|explorer|finder/i,
    text: `- ctrl+l lets you type a path. ctrl+f searches here. ctrl+h shows or hides hidden files on Linux.
- Two clicks open a file or a folder (count 2). One click selects it. f2 renames, ctrl+shift+n makes a folder.`,
  },
  {
    name: 'terminal',
    when: /terminal|konsole|xterm|alacritty|kitty|powershell|cmd\.exe/i,
    text: `- A terminal is not a code editor and not the program you were asked for. Use it only when the request is about commands.
- Every command waits for the user's approval, so prefer the program's own window or open_app.`,
  },
  {
    name: 'documents',
    when: /libreoffice|wps|\bword\b|excel|powerpoint|writer|calc|onlyoffice/i,
    text: `- Click where the text goes, then type. ctrl+s saves, ctrl+shift+s saves with a name, ctrl+z undoes.
- In a sheet: ctrl+home goes to the first cell, tab goes right, enter goes down.`,
  },
  {
    name: 'media',
    when: /spotify|vlc|youtube|deepin movie|deepin-music|rhythmbox/i,
    text: `- space plays and pauses. ctrl+f or ctrl+l searches in most players. f11 or f fills the screen.`,
  },
]

const written = ({ name, text }: Skill) => `How to use ${name} here:\n${text}`

export function systemSkill(system: string): string {
  return written(SYSTEMS.find(({ when }) => when.test(system || 'Linux'))!)
}

/** The skill for the window in front, unless it was given before. */
export function programSkill(window: string, given: Set<string>): string | null {
  const skill = PROGRAMS.find(({ when }) => when.test(window))
  if (!skill || given.has(skill.name)) {
    return null
  }
  given.add(skill.name)
  return written(skill)
}
