import React, { useMemo, useState } from 'react'
import { PackageOpen } from 'lucide-react'
import type { WorkRow } from '../../services/workIncome'
import { Board, Empty, Headline, Open, Panel, RecordTable, Stats, money, shortDate, sum, value } from './WorkWidgets'

function inventory(rows: WorkRow[]) {
  const products = new Set<string>()
  const stores = new Map<string, Map<string, WorkRow[]>>()
  for (const row of rows) {
    const { kind, store, product } = row.values
    if (kind !== '买入') continue
    products.add(product)
    if (!stores.has(store)) stores.set(store, new Map())
    const items = stores.get(store)!
    if (!items.has(product)) items.set(product, [])
    items.get(product)!.push(row)
  }
  return { products: Array.from(products), stores: Array.from(stores) }
}

const qty = (rows: WorkRow[], field = 'quantity') => rows.reduce((n, r) => n + value(r, field), 0)
const cost = (lots: WorkRow[]) => sum(lots, (r) => value(r, 'remainingCost'))

export default function WorkStock({ board }: { board: Board }) {
  const { current, rows } = board
  const bought = current.filter((r) => r.values.kind === '买入'),
    sold = current.filter((r) => r.values.kind === '卖出')
  const soldQty = qty(sold)
  const { products, stores } = useMemo(() => inventory(rows), [rows])
  const [selected, setSelected] = useState<[string, string]>()
  const lots = rows.filter((r) => r.values.kind === '买入')
  const chosen = selected && lots.filter((r) => r.values.store === selected[0] && r.values.product === selected[1])
  return (
    <>
      <Panel
        title="本月已实现利润"
        tools={<small>买入计入库存，卖出时扣除对应成本</small>}
        scene="business"
        variant="wd-hero"
      >
        <div className="wd-stock-totals">
          <div>
            <Headline amount={sum(sold, 'net')} />
            <small>
              当月买入 {qty(bought)} · 卖出 {soldQty}
            </small>
          </div>
          <Stats
            data={[
              ['销售额', money(sum(sold, 'gross'))],
              ['已售成本', money(sum(sold, (r) => r.cost - value(r, 'fee')))],
              ['卖出手续费', money(sum(sold, (r) => value(r, 'fee')))],
            ]}
          />
          <div>
            <div className="wd-subtitle">
              <PackageOpen size={17} />
              当前可售库存
            </div>
            <strong>{qty(lots, 'remainingQty')}</strong>
            <small>库存成本 {money(cost(lots))}</small>
          </div>
        </div>
      </Panel>
      <Panel title="平台与商品" tools={<small>当前库存 · 全部批次</small>}>
        {stores.length ? (
          <div className="wd-matrix">
            <table>
              <thead>
                <tr>
                  <th scope="col">采购平台</th>
                  {products.map((p) => (
                    <th key={p} scope="col">
                      {p}
                    </th>
                  ))}
                  <th scope="col">库存成本</th>
                </tr>
              </thead>
              <tbody>
                {stores.map(([store, items], i) => (
                  <tr key={store}>
                    <th scope="row">
                      <div>
                        <span
                          className={'wd-store wd-' + ['blue', 'violet', 'green', 'gold'][i % 4]}
                          aria-hidden="true"
                        >
                          {Array.from(store)[0]}
                        </span>
                        {store}
                      </div>
                    </th>
                    {products.map((product) => {
                      const lots = items.get(product)
                      if (!lots) return <td key={product}>—</td>
                      const remaining = qty(lots, 'remainingQty'),
                        initial = qty(lots)
                      const active = selected?.[0] === store && selected[1] === product
                      return (
                        <td key={product}>
                          <button
                            type="button"
                            aria-expanded={active}
                            aria-label={store + ' · ' + product + ' · 剩余 ' + remaining + ' · 查看批次'}
                            onClick={() => setSelected(active ? undefined : [store, product])}
                          >
                            <b className={remaining ? 'wd-green' : ''}>{remaining || '售完'}</b>
                            <small>
                              买 {initial} · 卖 {initial - remaining}
                            </small>
                            <span className="wd-stock-level" aria-hidden="true">
                              <i style={{ width: (initial ? (100 * remaining) / initial : 0) + '%' }} />
                            </span>
                          </button>
                        </td>
                      )
                    })}
                    <td>
                      <b>{money(cost([...items.values()].flat()))}</b>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty>先登记买入，再从可售批次里选择商品卖出。</Empty>
        )}
        {chosen?.length > 0 && (
          <>
            <div className="wd-foot">
              <b>{selected.join(' · ')} · 采购批次</b>
              <button type="button" className="wd-open" onClick={() => setSelected(undefined)}>
                收起批次
              </button>
            </div>
            <RecordTable
              board={board}
              items={chosen}
              cols={[
                [
                  '采购日期',
                  (r) => (
                    <>
                      {r.date}
                      <small>{r.title}</small>
                    </>
                  ),
                ],
                ['单价', (r) => money(value(r, 'price'))],
                ['采购手续费', (r) => money(value(r, 'fee'))],
                ['采购数量', (r) => r.values.quantity],
                ['剩余数量', (r) => r.values.remainingQty],
                ['库存成本', (r) => money(value(r, 'remainingCost'))],
              ]}
            />
          </>
        )}
      </Panel>
      <Panel title="本月买卖" tools={<Open onClick={() => board.showHistory()}>全部记录</Open>}>
        <RecordTable
          board={board}
          items={current.slice(0, 6)}
          cols={[
            [
              '商品',
              (r) => (
                <>
                  <b>
                    {r.values.kind} · {r.values.product}
                  </b>
                  <small>
                    {r.values.store} · {shortDate(r.date)}
                  </small>
                </>
              ),
            ],
            ['数量', (r) => r.values.quantity],
            ['单价', (r) => money(value(r, 'price'))],
            ['手续费', (r) => money(value(r, 'fee'))],
            [
              '净利润',
              (r) =>
                r.values.kind === '买入' ? (
                  '计入库存'
                ) : (
                  <b className={r.net < 0 ? 'wd-negative' : 'wd-green'}>{money(r.net)}</b>
                ),
            ],
          ]}
        />
      </Panel>
    </>
  )
}
