/** Label helpers for IDs that are defined in code. */
import type { DialogueKind, WorldKind } from '../types';
import { t, type MessageKey } from '.';

export const shotLabel = (id: string) => t(`enums.shots.${id}` as MessageKey);
export const worldKindLabel = (id: WorldKind) => t(`enums.worldKinds.${id}`);
export const dialogueKindLabel = (id: DialogueKind) => t(`enums.dialogueKinds.${id}`);
/** Generated layouts have IDs like `auto-5`. */
export const layoutLabel = (id: string) => t((id.startsWith('auto-') ? 'enums.layouts.auto' : `enums.layouts.${id}`) as MessageKey);
