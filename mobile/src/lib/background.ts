// Now and then, with the app closed, the phone lets it fetch the latest pots. That keeps
// the widgets right, sends anything still waiting, and means the app opens up to date.

import * as BackgroundTask from "expo-background-task";
import * as TaskManager from "expo-task-manager";
import { openSession } from "./session";

const NAME = "pots.refresh";

// Has to be set up as the app starts, before anything is on screen.
TaskManager.defineTask(NAME, async () => {
  const { store } = openSession();
  if (!store) return BackgroundTask.BackgroundTaskResult.Success;
  await store.sync();
  return store.status.connected ? BackgroundTask.BackgroundTaskResult.Success : BackgroundTask.BackgroundTaskResult.Failed;
});

/** Asks the phone for a turn about every half hour. It decides when. */
export async function refreshInBackground(on: boolean): Promise<void> {
  try {
    const already = await TaskManager.isTaskRegisteredAsync(NAME);
    if (on && !already) await BackgroundTask.registerTaskAsync(NAME, { minimumInterval: 30 });
    if (!on && already) await BackgroundTask.unregisterTaskAsync(NAME);
  } catch {
    // Switched off in the phone's settings: the app still refreshes when it's open.
  }
}
