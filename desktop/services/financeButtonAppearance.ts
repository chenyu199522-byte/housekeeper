import type { CSSProperties } from "react";
import type { User } from "../types";

export const defaultBankRewardsName = "额外收益";
export function bankRewardsName(user: Pick<User, "bankRewardsName">) {
  const name = user.bankRewardsName;
  return typeof name === "string" && name.trim() ? name.trim() : defaultBankRewardsName;
}

export const financeButtons = [
  ["quick", "快速记录"],
  ["last30", "自选时间"],
  ["month", "本月"],
  ["info", "信息"],
  ["cardFlow", "资产"],
  ["overview", "支出明细"],
  ["bankRewards", defaultBankRewardsName],
  ["planning", "规划"],
  ["ai", "人工智能见解"],
  ["export", "导出 CSV"],
] as const;
export const buttonPalette: Record<
  string,
  { label: string; background: string }
> = {
  teal: { label: "青绿", background: "#147d73" },
  blue: { label: "蓝色", background: "#2563a8" },
  purple: { label: "紫色", background: "#6555d8" },
  rose: { label: "玫红", background: "#a63760" },
  amber: { label: "琥珀", background: "#855c10" },
  slate: { label: "灰蓝", background: "#425269" },
};
export function financeButtonStyle(
  colors: Record<string, string> | undefined,
  id: string,
): CSSProperties | undefined {
  const color = buttonPalette[colors?.[id] || ""];
  return color
    ? {
        background: color.background,
        color: "#fff",
        borderColor: color.background,
      }
    : undefined;
}
