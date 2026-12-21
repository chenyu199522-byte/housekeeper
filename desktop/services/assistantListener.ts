// Register immediately. A command waits for the engine and is rechecked after loading.
export function installAssistantEntryBridge(userId: string) {
  const native = window.katanos;
  if (!native?.onAssistantEntryRequest || !native.assistantEntryReady || !native.assistantEntryReply) return () => {};
  let disposed = false;
  const off = native.onAssistantEntryRequest(async request => {
    if (disposed || request.userId !== userId) return;
    try {
      const {auditExternal,recordControlRejection} = await import('./externalActivity');
      if (disposed) return;
      if (request.rejection) return await recordControlRejection(userId,'assistant',request.rejection);
      const {executeAssistantCommand} = await import('./assistantEntryBridge');
      if (disposed) return;
      const result = await auditExternal(userId,'assistant',request.command,trace => {
        if (disposed) throw new Error('当前个人资料或窗口已变化，请重新操作');
        return executeAssistantCommand(userId,request.command,trace,'external');
      });
      if (!disposed) await native.assistantEntryReply({id: request.id, result});
    } catch (error) {
      if (!disposed && !request.rejection) await native.assistantEntryReply({id: request.id, error: String(error?.message || error)});
    }
  });
  void native.assistantEntryReady(userId).catch(() => {});
  return () => { disposed = true; off(); void native.assistantEntryReady(null).catch(() => {}); };
}
