import React from 'react';
import { ChevronRight, ContactRound, Landmark, Stethoscope } from 'lucide-react';
import type { InformationArchive } from '../types';
import './archive-contacts.css';

type Line = { label: string; value: string };

function readLine(text: string): Line {
  const field = /^([^:：]{1,24})[:：]\s*(.+)$/u.exec(text);
  if (!field || /^\w+:\/\//.test(text)) return { label: '', value: text };
  return { label: field[1].trim(), value: field[2].trim() };
}

function contactPresentation(record: InformationArchive, category: string) {
  const lines = record.description.split(/\r?\n/).map(s => s.trim()).filter(Boolean).map(readLine);
  const field = (...labels: string[]) => lines.find(line => labels.includes(line.label))?.value;
  const first = lines[0];
  const intro = first && !first.label ? first.value : '';
  const role = intro.split(/[；;]/, 1)[0].trim();
  const doctor = role.length <= 18 && /(?:医生|医师)$/.test(role);
  const bank = /银行|bank/i.test(category) || !!field('分行', 'NMLS', '银行');
  const org = field('机构', '所属机构', '银行', '单位');
  const bankTitle = bank && intro.length <= 60 ? intro : '';
  let identity = record.affiliation || (doctor ? role : org || bankTitle) || '';
  if (/^u\.?\s*s\.?\s*bank$/i.test(identity)) identity = 'US BANK';
  const contacts: Line[] = [];
  const details: Line[] = [];
  const sources: Line[] = [];
  const notes: string[] = [];
  if (record.phone) contacts.push({label: '电话', value: record.phone});
  if (record.email) contacts.push({label: '邮箱', value: record.email});
  for (const line of lines) {
    if (!line.label) {
      if (line === first && doctor) {
        const specialty = intro.slice(role.length).replace(/^[；;]\s*/, '').trim();
        if (specialty) details.push({label: '专科', value: specialty});
      } else if (!(line === first && bankTitle && !org)) notes.push(line.value);
    } else if (line.label === '来源') sources.push(line);
    else if (/电话|直线|传真|邮箱|热线|小时银行服务/.test(line.label)) {
      const sameNumber = record.phone && line.value.startsWith(record.phone) && /^(?:\s*[（(]|[。.]?$)/.test(line.value.slice(record.phone.length));
      if (sameNumber && /^(?:电话|直线)$/.test(line.label)) contacts[0] = line;
      else if (!contacts.some(item => item.label === line.label && item.value === line.value)) contacts.push(line);
    } else details.push(line);
  }
  const kind = doctor || record.category === 'medical' ? 'medical' : bank ? 'bank' : 'person';
  const Icon = kind === 'medical' ? Stethoscope : kind === 'bank' ? Landmark : ContactRound;
  return { identity, kind, Icon, caption: field('分行', '部门', '职位', '机构', '单位'), contacts, details, notes, sources };
}

type ContactProps = { record: InformationArchive; category: string; group?: string };

export function ArchiveCard({record, category, group, onOpen}: ContactProps & {onOpen: () => void}) {
  const {identity, kind, Icon, caption} = contactPresentation(record, category);
  return <button type="button" className="ar-card" data-kind={kind} aria-label={`打开档案：${record.name}`} aria-description={identity || category} onClick={onOpen}>
    <span className="ar-card-top"><span className="ar-emblem"><Icon size={22}/></span><span>{category}</span></span>
    <strong translate="no" className="ar-title">{identity || record.name}</strong>
    {identity && <span translate="no" className="ar-name">{record.name}</span>}
    {record.cover && <img className="ar-cover" src={record.cover} alt="" loading="lazy"/>}
    <span className="ar-card-foot"><span translate="no">{group || (caption !== identity && caption) || record.phone || record.email}</span><ChevronRight size={17}/></span>
  </button>;
}

function Fields({title, rows}: {title: string; rows: Line[]}) {
  if (!rows.length) return null;
  return <section className="ar-section"><h4>{title}</h4><dl>{rows.map((row, index) =>
    <div className="ar-line" key={index}><dt>{row.label}</dt><dd translate="no">{row.value}</dd></div>)}</dl></section>;
}

export function ArchiveDetails({record, category, group}: ContactProps) {
  const {identity, kind, Icon, contacts, details, notes, sources} = contactPresentation(record, category);
  return <article className="ar-details" data-kind={kind}>
    <header className="ar-hero"><span className="ar-emblem"><Icon size={28}/></span><div>
      {identity && <strong translate="no" className="ar-title">{identity}</strong>}
      <h3 translate="no" className={identity ? 'ar-name' : 'ar-title'}>{record.name}</h3>
      <p className="ar-meta">类别：{category}{group && <span>分组：{group}</span>}</p>
    </div></header>
    <Fields title="联系方式" rows={contacts}/>
    <Fields title="机构与档案资料" rows={details}/>
    {notes.length > 0 && <section className="ar-section"><h4>简介</h4><p translate="no">{notes.join('\n')}</p></section>}
    {record.cover && <details className="ar-section ar-original"><summary>查看名片或资料原图</summary><img src={record.cover} alt={record.name + "的档案封面"}/></details>}
    <Fields title="资料来源" rows={sources}/>
  </article>;
}
