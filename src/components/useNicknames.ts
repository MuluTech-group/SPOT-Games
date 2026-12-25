import { useDbValue } from '../features/board/useBoard';
import type { Db } from '../lib/db/types';
import { EVENT_ID } from '../lib/db/event';
import {
  isNicknameBlocked,
  nicknameOf,
  nicknamesOn,
  type NicknameBlockMap,
  type NicknameMap,
} from '../lib/domain/nickname';

export interface NicknameState {
  nicknames: NicknameMap;
  blocks: NicknameBlockMap;
  /** settings/nicknamesOn (on by default). */
  on: boolean;
  loaded: boolean;
  /** Saved nickname of a team, or null. */
  of: (teamId: string) => string | null;
  blocked: (teamId: string) => boolean;
}

/** Live nicknames, blocks and the host switch, for any page that shows team names. */
export function useNicknames(db: Db, eventId: string = EVENT_ID): NicknameState {
  const base = 'events/' + eventId;
  const nicknames = useDbValue<NicknameMap>(db, base + '/nicknames');
  const blocks = useDbValue<NicknameBlockMap>(db, base + '/nicknameBlocks');
  const setting = useDbValue<unknown>(db, base + '/settings/nicknamesOn');
  const on = nicknamesOn({ nicknamesOn: setting.value });
  return {
    nicknames: nicknames.value,
    blocks: blocks.value,
    on,
    loaded: nicknames.loaded && setting.loaded,
    of: (teamId: string) => nicknameOf(nicknames.value, teamId),
    blocked: (teamId: string) => isNicknameBlocked(blocks.value, teamId),
  };
}
