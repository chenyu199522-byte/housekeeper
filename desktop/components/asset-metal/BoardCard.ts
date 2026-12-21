import type {AssetCard} from '../../services/assetOverview'
import type {FlowNode} from '../../services/cardFlowModel'
import type {WalletIdentity} from '../WalletFace'
import type {WalletProduct} from '../../services/walletBenefits'

// A wallet entry is displayable even when no balance/statement account exists.
// Keep it out of the financial data model and dispatch actions by node ID.
export type StandaloneCard = {
  id: string
  name: string
  credit: boolean
  node: FlowNode
  identity: WalletIdentity
  product?: WalletProduct
  dueDay?: number
  billDay?: number
  reward?: never
}
export type BoardCard = AssetCard | StandaloneCard
export const standalone = (card: BoardCard): card is StandaloneCard => 'node' in card

// The same local artwork and order survive the first expense on a wallet card.
export const standaloneKey = (nodeId: string) => 'wallet:' + nodeId
export const faceKeyFor = (accountId: string, originalId?: string) => originalId ? standaloneKey(originalId) : accountId
export const preferenceKey = (card: BoardCard) =>
  standalone(card) ? card.id : faceKeyFor(card.id, card.account.originalWalletCardId)
