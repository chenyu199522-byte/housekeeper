import {displayProps} from './display'
import * as ReactJSX from 'react/jsx-dev-runtime'
export {Fragment} from 'react/jsx-dev-runtime'
export function jsxDEV(type:any,props:any,...rest:any[]){return (ReactJSX.jsxDEV as any)(type,displayProps(type,props),...rest)}
