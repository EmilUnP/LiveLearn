// The host's room settings, kept on their computer. Separate from HostRoom so the
// home page can check for a saved room without loading the whole room engine.

import { readJson, removeKey, writeJson } from './storage';

export interface RoomConfig {
  code: string;
  name: string;
  password: string;
  createdAt: number;
}

const CONFIG_KEY = 'livelearn.host.v1';

export const loadHostConfig = () => readJson<RoomConfig>(CONFIG_KEY);
export const saveHostConfig = (c: RoomConfig) => writeJson(CONFIG_KEY, c);
export const forgetHostConfig = () => removeKey(CONFIG_KEY);
