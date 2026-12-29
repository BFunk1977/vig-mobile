"use strict";

// A move may change the entry ID. Use only a server-confirmed mapping for undo.
function moveMail(dispatch, store, from, to, entryid) {
  if (!store || !from || !to || !entryid || from === to) throw Error("Ungültiges Ziel");
  const save = {
    store_entryid: store, parent_entryid: from, entryid,
    message_action: {
      action_type: "move", destination_store_entryid: store,
      destination_parent_entryid: to, track_new_entryids: true
    }
  };
  const response = dispatch({ itemmodule: { move: { save } } });
  function confirmMove(response) {
    const result = response?.itemmodule?.move;
    if (!result?.success || result.error) throw Error("Verschieben nicht bestätigt");
    const undo = result.success.undo;
    const newId = undo?.new_entryids?.[entryid];
    if (!newId || undo.destination_store_entryid !== store || undo.destination_parent_entryid !== to) return null;
    let used = false;
    return () => {
      if (used) return;
      used = true;
      return moveMail(dispatch, store, to, from, newId);
    };
  }
  return response?.then ? response.then(confirmMove) : confirmMove(response);
}
if (typeof module !== "undefined") module.exports = moveMail;
