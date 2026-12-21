/*! Modified by YU for Housekeeper. Based on KatanOS by Kevin Ricchiuto (Apache-2.0). */
import React from "react";
import FinanceFilterMenu from "./FinanceFilterMenu";
import "./settings-controls.css";
export interface SelectOption {value:string;label:string;icon?:React.ReactNode}
interface SelectProps {value:string;onChange:(value:string)=>void;options:SelectOption[];placeholder?:string;className?:string;buttonClassName?:string;disabled?:boolean}
export default function Select({value,onChange,options,placeholder="选择选项",className="",buttonClassName="",disabled=false}:SelectProps) {
  return <div className={className}><FinanceFilterMenu label={placeholder} value={value} onChange={onChange} options={options}
    placeholder={placeholder} disabled={disabled} searchable={options.length>10} buttonClassName={`settings-select-button ${buttonClassName}`}/></div>;
}
