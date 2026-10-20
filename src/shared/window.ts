export type ChatWindowAction = 'status' | 'minimize' | 'maximize' | 'fullscreen' | 'exit-fullscreen'
export interface ChatWindowState {
  maximized: boolean
  fullscreen: boolean
}
