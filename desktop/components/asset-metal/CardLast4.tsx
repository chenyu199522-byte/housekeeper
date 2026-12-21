import React from 'react'
import type {User} from '../../types'
import {profileNodeId} from '../../services/cardFlowModel'
import {profileOf} from '../../services/walletBenefits'
import './card-last4.css'

// Do not derive a suffix from a longer number, an account name or bank metadata.
function validSuffix(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9]{4}$/.test(value)
}

export function nodeLast4(user: User, nodeId: string) {
  const value = profileOf(user, nodeId)?.last4
  return validSuffix(value) ? value : undefined
}

export function accountLast4(user: User, accountId: string) {
  const id = profileNodeId(accountId)
  const nodes = user.cardFlow?.nodes ?? []
  const canonical = nodes.find(n => n.id === id)
  if (canonical?.accountId && canonical.accountId !== accountId) return
  if (canonical || profileOf(user, id)) return nodeLast4(user, id)
  const linked = nodes.filter(n => n.accountId === accountId)
  return linked.length === 1 ? nodeLast4(user, linked[0].id) : undefined
}

export function CardLast4({value}: {value?: string}) {
  if (!validSuffix(value)) return null
  return <span className="card-last4" aria-label={'尾号 ' + value}>{value}</span>
}
