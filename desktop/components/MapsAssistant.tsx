/*! Modified by YU for Housekeeper. Based on KatanOS by Kevin Ricchiuto (Apache-2.0). */

import React, {useLayoutEffect, useRef, useState} from 'react';
import {MapPin} from 'lucide-react';

export type ApproximateLocation={lat:number;lon:number};

// Share only the two rounded values shown here. Never persist or reverse-geocode them.
export default function MapsAssistant({value,onChange,disabled}:{
  value?:ApproximateLocation;onChange:(next?:ApproximateLocation)=>void;disabled?:boolean;
}){
  const request=useRef(0);
  const [pending,setPending]=useState(false);
  const [error,setError]=useState('');
  useLayoutEffect(()=>()=>{request.current++;},[]);
  function locate(){
    setError('');
    const id=++request.current;
    if(value||pending){setPending(false);onChange();return;}
    const failed=()=>{
      if(request.current===id){setPending(false);setError('未取得位置，可在问题中手动填写城市。');}
    };
    if(!navigator.geolocation){failed();return;}
    setPending(true);
    try{
      navigator.geolocation.getCurrentPosition(({coords})=>{
        if(request.current!==id)return;
        if(!Number.isFinite(coords.latitude)||!Number.isFinite(coords.longitude)){failed();return;}
        setPending(false);
        onChange({lat:Number(coords.latitude.toFixed(2)),lon:Number(coords.longitude.toFixed(2))});
      },failed,{enableHighAccuracy:false,maximumAge:0,timeout:6000});
    }catch{failed();}
  }
  return <div className="hk-ai-location">
    <button type="button" disabled={disabled} aria-pressed={!!value||pending} onClick={locate}>
      <MapPin size={15}/>{value?'移除位置':pending?'取消定位':'使用近似位置'}
    </button>
    <span role="status">{error||(value?'将附上坐标 '+value.lat+', '+value.lon:pending?'定位中…':'不附带位置')}</span>
  </div>;
}
