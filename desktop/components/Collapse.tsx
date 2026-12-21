import React from "react";
import {instantMotion} from "./motion";

/** Stable-width, reversible disclosure; closed controls are immediately inert. */
export default function Collapse({open, children, className = "", id}: {
  open:boolean; children:React.ReactNode; className?:string; id?:string;
}) {
  return <div id={id} className={`hk-reveal ${className}`} data-open={open}
    data-instant={instantMotion()} aria-hidden={!open} inert={!open}>
    <div className="hk-reveal-clip"><div className="hk-reveal-content">{children}</div></div>
  </div>;
}
