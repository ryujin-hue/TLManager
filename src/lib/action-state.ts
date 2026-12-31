export interface ActionState {
  ok?: string;
  error?: string;
}

export const EMPTY_ACTION_STATE: ActionState = {};

export function actionError(message: string): ActionState {
  return { error: message };
}

export function actionOk(message: string): ActionState {
  return { ok: message };
}
