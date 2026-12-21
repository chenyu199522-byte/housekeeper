import React from 'react'
import type { WorkKind } from '../../services/workIncome'

// Decorative vignettes use the occupation's tint. Never encode payroll data in them.
function City() {
  return (
    <>
      <circle cx="210" cy="53" r="42" opacity=".17" />
      <circle cx="210" cy="53" r="34" fill="none" stroke="currentColor" opacity=".38" />
      {[
        [6, 83, 31],
        [43, 69, 25],
        [74, 42, 30],
        [112, 64, 18],
        [140, 24, 33],
        [182, 76, 23],
        [214, 57, 43],
        [264, 33, 27],
        [297, 70, 28],
      ].map(([x, y, w], i) => (
        <g key={x} transform={'translate(' + x + ' ' + y + ')'}>
          <path
            d={`M0 100V0L${w * 0.72} -6L${w} -1V100`}
            fillOpacity={0.08 + i * 0.018}
            stroke="currentColor"
            strokeOpacity=".44"
          />
          <path d={`M${w * 0.72} -6V100`} stroke="currentColor" opacity=".5" />
          {Array.from({ length: Math.ceil((104 - y) / 8) }, (_, j) => (
            <path
              key={j}
              d={`M4 ${j * 8 + 6}l${w * 0.72 - 7} -2`}
              stroke="currentColor"
              strokeDasharray="2 2"
              strokeWidth="3"
              opacity={j % 3 === 0 ? 0.82 : 0.4}
            />
          ))}
        </g>
      ))}
      <path d="M152 21V6M268 32V20M63 46H40m10-5H18m163-17h43m-10-5h28" stroke="currentColor" opacity=".66" />
    </>
  )
}

function Dial() {
  return (
    <>
      {[45, 55, 64, 79, 100, 124, 152].map((r, i) => (
        <circle
          cx="218"
          cy="64"
          r={r}
          key={r}
          stroke="currentColor"
          strokeWidth={i === 1 ? 1.5 : 1}
          fill="none"
          opacity={i === 1 ? 0.7 : 0.32}
        />
      ))}
      {Array.from({ length: 60 }, (_, i) => (
        <path
          key={i}
          d={i % 5 ? 'M218 12v3' : 'M218 12v8'}
          transform={'rotate(' + 6 * i + ' 218 64)'}
          stroke="currentColor"
          strokeWidth={i % 5 ? 1 : 2}
          opacity={i % 5 ? 0.5 : 0.86}
        />
      ))}
      <path d="M195 46L218 64L244 33" stroke="currentColor" strokeWidth="3" strokeLinecap="round" fill="none" />
      <path d="M212 61L255 83" stroke="currentColor" />
      <circle cx="218" cy="64" r="4" />
      <path d="M31 62h93m-41-8h61m-60 18h31M247 25h58" stroke="currentColor" opacity=".62" strokeDasharray="2 3" />
    </>
  )
}

function Flight() {
  return (
    <>
      <path
        d="M1 94Q118 100 114 68C110 46 70 55 80 76Q97 113 186 52"
        stroke="currentColor"
        strokeDasharray="4 4"
        fill="none"
      />
      <g stroke="currentColor" strokeLinejoin="round" strokeWidth="1.25">
        <path d="M158 38L282 12L236 92L211 58Z" fillOpacity=".16" />
        <path d="M189 50L282 12L208 56L194 77Z" fillOpacity=".36" />
        <path d="M194 77L206 56L217 64Z" fillOpacity=".6" />
      </g>
      {[0, 1, 2].map((i) => (
        <path key={i} d={`M${249 + i * 10} ${98 - i * 5}l38 -17`} stroke="currentColor" opacity=".52" />
      ))}
    </>
  )
}

function Parcels() {
  return (
    <>
      {[
        [96, 78],
        [168, 78],
        [240, 78],
        [168, 21],
      ].map(([x, y], i) => (
        <g
          key={i}
          transform={'translate(' + x + ' ' + y + ')'}
          stroke="currentColor"
          strokeLinejoin="round"
          strokeOpacity=".86"
        >
          <path d="M0 0L34 -17L68 0L34 17Z" fillOpacity=".31" />
          <path d="M0 0V38L34 55V17Z" fillOpacity=".14" />
          <path d="M34 17V55L68 38V0Z" fillOpacity=".06" />
          <path d="M13 -7L21 -11L55 6V19L47 23V10Z" fillOpacity=".51" stroke="none" />
          <path d="M7 25L21 32M7 29L15 33" fill="none" />
        </g>
      ))}
      <path d="M110 58l36-18m-19 2 16-8M249 36l39 19m-26-20 16 8" fill="none" stroke="currentColor" opacity=".54" />
    </>
  )
}

function Summit() {
  return (
    <>
      <circle cx="142" cy="53" r="25" opacity=".17" />
      <path d="M8 96L107 50L155 73L214 24L256 63L289 46L330 76V120H8Z" fillOpacity=".15" stroke="currentColor" />
      <path d="M214 24L189 69L215 60L236 77ZM107 50L95 77L116 65L144 74ZM289 46L273 76L302 60Z" opacity=".43" />
      <path d="M40 104L124 78L148 95L214 65L251 91L300 68L326 78V120H40Z" fillOpacity=".23" stroke="currentColor" />
      <path d="M214 24V4L237 9L214 16" stroke="currentColor" />
      <path d="M66 104Q91 81 151 79T212 32" stroke="currentColor" strokeDasharray="4 5" fill="none" />
      {[82, 144, 192].map((x, i) => (
        <circle key={x} cx={x} cy={[94, 80, 67][i]} r="3" />
      ))}
    </>
  )
}

function Wave() {
  return (
    <g fill="none" stroke="currentColor">
      {Array.from({ length: 22 }, (_, i) => (
        <path
          key={i}
          opacity={0.25 + 0.023 * i}
          d={`M0 ${102 - i * 1.8}C105 ${70 - i * 4.6} 145 ${-82 + i * 10} 207 ${56 + i * 0.8}S298 ${152 - i * 9} 340 ${-15 + i * 3}`}
        />
      ))}
    </g>
  )
}
const scenes = { salary: City, hourly: Dial, studio: Flight, business: Parcels, sales: Summit, custom: Wave }
export default function WorkScene({ kind }: { kind: WorkKind }) {
  if (kind === 'driver') return null
  const Drawing = scenes[kind]
  return (
    <svg
      className="wi-scene"
      viewBox="0 0 320 110"
      aria-hidden="true"
      focusable="false"
      fill="currentColor"
      preserveAspectRatio="xMaxYMid meet"
    >
      <Drawing />
    </svg>
  )
}
