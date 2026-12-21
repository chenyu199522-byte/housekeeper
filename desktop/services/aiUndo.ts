import { verifyOwner, type UndoInfo } from './assistantActivity'
import { receiptText, receiptDigest } from './aiReceipt'
import { getCurrentUserValue } from './currentUser'
import { changeWallet } from './walletWrite'
import { rewardRepository } from './bank-rewards/repository'
import { getWork, saveWork } from './workIncomeStore'
import { ubRepository } from './ub-ledger/repository'
import { timeUsageSignature } from './ub-ledger/timeUsage'

function check(value: unknown): asserts value {
  if (!value) throw Error('原记录已改变、已撤销或有新关联，未覆盖现有资料。')
}
export async function reverseOperation(owner: string, u: UndoInfo) {
  const guard = () => verifyOwner(owner)
  guard()
  if (u.kind === 'batch') return (await import('./aiToolActions')).undoToolBatch(owner, u.batchId)
  const { id, digest } = u
  async function matches(value: unknown) {
    check(value && (await receiptDigest(value)) === digest)
    guard()
  }
  switch (u.kind) {
    case 'card': {
      const state = getCurrentUserValue()?.cardFlow
      const node = state?.nodes.find((n) => n.id === id)
      check(state && node)
      const profile = state.walletProfiles?.find((p) => p.nodeId === id)
      await matches([node, profile])
      await changeWallet(owner, (user) => {
        guard()
        const now = user.cardFlow
        check(now && receiptText(now) === receiptText(state))
        const next = { ...now, nodes: now.nodes.filter((n) => n.id !== id) }
        if (now.walletProfiles) next.walletProfiles = now.walletProfiles.filter((p) => p.nodeId !== id)
        check(!JSON.stringify(next).includes(id))
        user.cardFlow = next
      })
      break
    }
    case 'offer': {
      const original = rewardRepository.read(owner).offers.find((o) => o.id === id)
      await matches(original)
      await rewardRepository.mutate(owner, (state) => {
        guard()
        const found = state.offers.filter((o) => o.id === id)
        check(found.length === 1 && receiptText(found[0]) === receiptText(original))
        state.offers = state.offers.filter((o) => o.id !== id)
        check(!JSON.stringify(state).includes(id))
      })
      break
    }
    case 'work': {
      const { state } = getWork(owner)
      await matches(state.entries.find((e) => e.id === id))
      await saveWork(owner, state.revision, { remove: id }, [], guard)
      break
    }
    case 'departure': {
      const current = timeUsageSignature(ubRepository.read(owner).state.timeUsage)
      await matches(current)
      check(u.prior)
      await ubRepository.correctTimeUsageSession(owner, id, { departedAt: u.prior }, current, guard)
      break
    }
    default:
      throw Error('无法识别撤销凭据。')
  }
  return '已撤销，并保留操作记录。'
}
