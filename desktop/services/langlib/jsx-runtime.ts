import {displayProps} from './display'
import * as ReactJSX from 'react/jsx-runtime'
export {Fragment} from 'react/jsx-runtime'
export function jsx(type:any,props:any,...rest:any[]){return (ReactJSX.jsx as any)(type,displayProps(type,props),...rest)}
export function jsxs(type:any,props:any,...rest:any[]){return (ReactJSX.jsxs as any)(type,displayProps(type,props),...rest)}
