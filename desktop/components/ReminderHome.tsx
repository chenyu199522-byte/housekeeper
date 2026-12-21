import React, { useRef } from "react";
import type { User } from "../types";
import { navigateTo, type NavigationRequest } from "../services/navigation";
import { modulesService } from "../services/modules";
import { flushPendingEdits } from "../services/pendingEdits";
import FinancePending from "./FinancePending";

/** Links to the owning page without creating a second record or notification. */
export default function ReminderHome({ user, reminderId, onHandled }: {
  user: User; reminderId?: string; onHandled?: () => void;
}) {
  const opening = useRef(false);
  const openSource = async (request: NavigationRequest) => {
    if (opening.current) return;
    if (!modulesService.isRouteAccessible(user, request.page)) {
      window.dispatchEvent(new CustomEvent("katanos:notify", { detail: {
        title: "来源模块已关闭",
        message: "请在设置 → 模块中启用后查看。",
        type: "warning",
      } }));
      return;
    }
    opening.current = true;
    try {
      await flushPendingEdits();
      navigateTo(request);
    } catch (error) {
      window.dispatchEvent(new CustomEvent("katanos:notify", { detail: {
        title: "保存未完成",
        message: `当前页面已保留，请重试。${error instanceof Error ? error.message : ""}`,
        type: "error",
      } }));
    } finally { opening.current = false; }
  };
  return <React.Fragment key={user.id}>
    <FinancePending user={user} reminderId={reminderId} onHandled={onHandled} onOpenSource={openSource}
      onBank={(rewardOfferId, rewardAccountId) => openSource({page:"finance", rewardOfferId, rewardAccountId})}
      onPlanning={recurringId => openSource({page:"finance", recurringId})}
      onAccount={assetAccountId => openSource({page:"finance", assetAccountId})}
      onTransactions={() => openSource({page:"finance", incomeClass:"unclassified"})}
    />
  </React.Fragment>;
}
