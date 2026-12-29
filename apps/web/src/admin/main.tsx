import React, { useState, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { LayoutDashboard, Users, Files, ShieldCheck, FolderOpen, Settings, History, Bell, Moon, Sun, Menu, X, CalendarDays, ChevronDown, Download, ArrowRight, ChevronRight, TrendingUp, TrendingDown, Eye, FileText, CircleHelp, Search, Check, Globe } from 'lucide-react'
import './style.css'
import '../motion.css'

const series = [
 [31,36,35,46,43,52,48,53,61,57,60,74,71,79],
 [32,40,36,42,56,51,54,49,60,65,58,66,69,76],
 [39,53,47,45,57,62,54,64,69,55,50,59,53,49],
 [28,40,36,52,45,58,51,56,66,59,69,75,68,82]
]
const activity = [420,550,480,640,760,690,540,620,890,950,840,760,880,1070,1160,990,870,960,1230,1310,1160,1010,1180,1480,1360,1220,1340,1570,1610,1490]
const previous = [270,340,380,320,450,460,370,430,550,610,530,460,560,710,730,650,540,670,780,870,780,710,760,930,840,770,910,1050,990,1100]
function path(values:number[], w:number,h:number,max:number){
  const step = w/(values.length-1)
  const y = (i:number)=>h*(1-values[i]/max)
  return values.reduce((d,_,i)=>i ? d+' C'+(i-.5)*step+' '+y(i-1)+' '+(i-.5)*step+' '+y(i)+' '+i*step+' '+y(i) : 'M0 '+y(0),'')
}
const colors = ['var(--brand)','#14b898','#f29542','#9870e9']
const names = ['@linebreak','@polaris','@paperplane','@atlas','@mono','@north']
const iconList = [LayoutDashboard,Users,Files,FolderOpen,ShieldCheck,History,Settings,CircleHelp]
const format = (n:number)=>n.toLocaleString('ru-RU')
type Translate = (ru:string,en:string)=>string

function Chart({t,days,en}:{t:Translate,days:number,en:boolean}){
 const [metric,setMetric]=useState(0)
 const [hover,setHover]=useState<number>()
 const count = days===90?30:days
 const factor = [1,.1,10][metric]
 const data = activity.slice(-count).map((v,i)=>Math.round((metric===1?previous[previous.length-count+i]+(i%3)*230:v)*factor))
 const past = previous.slice(-count).map(v=>Math.round(v*factor*(metric===1?.7:1)))
 const max = 2000*factor
 const index = hover!==undefined && hover<count ? hover : count-1
 const date = (i:number)=> new Date(2026,11,27-(count-1-i)*days/count).toLocaleDateString(en?'en-US':'ru-RU',{day:'numeric',month:'short'}).replace('.','')
 const line = path(data,600,200,max)
 return <section className="chart">
   <div className="row"><h2>{t('Активность','Activity')}</h2>
   <label className="btn small"><select aria-label={t('Метрика','Metric')} value={metric} onChange={e=>setMetric(+e.target.value)}>
    {[t('Пользователи','Users'),t('Статьи','Articles'),t('Просмотры','Views')].map((s,i)=><option key={i} value={i}>{s}</option>)}
   </select><ChevronDown/></label></div>
   <div className="legend"><span>{t('Текущий период','Current period')}</span><span>{t('Прошлый период','Previous period')}</span></div>
   <div className="plot" onPointerLeave={()=>setHover(undefined)} onPointerMove={e=>{
    const rect=e.currentTarget.getBoundingClientRect()
    setHover(Math.max(0,Math.min(count-1,Math.round((e.clientX-rect.left)/rect.width*(count-1)))))
   }}>
   {[0,1,2,3,4].map(i=><div key={i} className="gridline" style={{bottom:i*25+'%'}}><span>{format(max*i/4)}</span></div>)}
   <svg viewBox="0 0 600 200" preserveAspectRatio="none">
    <defs><linearGradient id="wash" x1="0" x2="0" y1="0" y2="1"><stop stopColor={colors[0]} stopOpacity=".23"/><stop offset="1" stopColor={colors[0]} stopOpacity=".01"/></linearGradient></defs>
    <path d={line+' L600 200H0Z'} fill="url(#wash)"/>
    <path d={path(past,600,200,max)} stroke="#abb4cb" strokeDasharray="5 6" strokeWidth="2" fill="none"/>
    <path d={line} stroke={colors[0]} strokeWidth="3" fill="none"/>
   </svg>
   {Array.from({length:days===7?4:6},(_,i)=><small key={i} style={{left:i*100/(days===7?3:5)+'%'}}>{date(Math.round(i*(count-1)/(days===7?3:5)))}</small>)}
   <div className="point" style={{left:index*100/(count-1)+'%',bottom:data[index]*100/max+'%'}}>
    {hover!==undefined&&<b style={index<count/2?{left:10}:{right:10}}>{date(index)} · {format(data[index])} / {format(past[index])}</b>}
   </div></div>
 </section>
}

function App(){
 const [en,language]=useState(false)
 const t:Translate=(ru,eng)=>en?eng:ru
 const [dark,theme]=useState(false)
 const [page,go]=useState(0)
 const [drawer,open]=useState(false)
 const [days,period]=useState(30)
 const [search,query]=useState('')
 const [detail,show]=useState(0)
 const dialog=useRef<HTMLDialogElement>(null)
 const [resolved,resolve]=useState<Record<number,number>>({})
 const [flags,toggle]=useState([true,true,false,true])
 const [events,log]=useState<string[]>([])
 const labels=[t('Обзор','Overview'),t('Пользователи','Users'),t('Статьи','Articles'),t('Проекты','Projects'),t('Модерация','Moderation'),t('Журнал действий','Activity log'),t('Настройки','Settings'),t('Справка','Help')]
 const titles=[t('Как писать каждый день','Writing every day'),t('Типографика в интерфейсах','Interface typography'),t('Заметки о тишине','Notes on silence'),t('Городские истории','Urban stories'),t('Письмо из будущего','Letter from the future'),t('Карта идей','Map of ideas')]
 const projects=[t('Редакция','Editorial team'),t('Дизайн-система','Design system'),t('Сборник эссе','Essays'),t('Путеводитель','Guide'),t('Рассказы','Stories'),t('База знаний','Knowledge base')]
 const reasons=[t('Спам','Spam'),t('Авторские права','Copyright'),t('Оскорбления','Abuse'),t('Спам','Spam'),t('Оскорбления','Abuse'),t('Спам','Spam')]
 const notes=[t('В конце статьи несколько рекламных ссылок.','Several promotional links at the end.'),t('Иллюстрации взяты из другого издания без указания источника.','Illustrations copied without credit.'),t('В тексте есть оскорбления в адрес автора.','The text insults an author.')]
 const statuses=[t('На проверке','Pending'),t('Отклонена','Dismissed'),t('Заблокировано','Blocked')]
 const pending=titles.map((_,i)=>i).filter(i=>!resolved[i])
 const settings=[['Регистрация новых пользователей','New registrations'],['Публичные статьи','Public articles'],['Проверка первой публикации','Review first publication'],['Гостевой доступ по ссылке','Guest links']]
 const metrics=[labels[1],labels[2],labels[3],t('Просмотры','Views')]
 const values=days===30?[12846,3274,486,184290]:days===7?[5180,834,156,43610]:[25780,8350,987,521460]
 const changes=days===30?[12.8,8.4,-2.1,18.6]:days===7?[7,5.3,-1.7,11]:[21,13,-4,25]
 const jump=(p:number)=>{go(p);open(false);query('');window.scrollTo(0,0)}
 const record=(ru:string,eng:string)=>log(old=>[ru+'|'+eng,...old])
 function exportReport(){
   const a=document.createElement('a')
   a.href='data:text/csv;charset=utf-8,'+encodeURIComponent('\ufeff'+[t('Метрика;Дней;Значение;Изменение (%)','Metric;Days;Value;Change (%)'),...metrics.map((m,i)=>[m,days,values[i],changes[i]].join(';'))].join('\r\n'))
   a.download='type-club-'+days+'.csv'
   a.click()
   record('Экспорт отчёта за '+days+' дн.','Report exported for '+days+' days')
 }
 const queue=page===0||page===4
 const rows=page===1?names:page===3?projects:titles
 const list=(page===0?pending.slice(0,3):rows.map((_,i)=>i)).filter(i=>[rows[i],names[i],queue?reasons[i]:''].join(' ').toLowerCase().includes(search.toLowerCase()))
 const action=(n:number)=>{
   resolve({...resolved,[detail]:n})
   record((n===1?'Жалоба отклонена · ':'Статья заблокирована · ')+names[detail],(n===1?'Report dismissed · ':'Article blocked · ')+names[detail])
   dialog.current?.close()
 }
 return <div className={dark?'admin night':'admin'}>
 {drawer&&<div className="shade" onClick={()=>open(false)}/>}
 <aside className={drawer?'shown':''}>
  <strong className="brand"><img src="/icons/icon_64x64.png" width="34"/>Type Club</strong>
  {labels.map((s,i)=>{
    const Icon=iconList[i]
    return <React.Fragment key={i}>{(i===0||i===5)&&<small>{i===0?t('Управление','Management'):t('Система','System')}</small>}
    <button className={page===i?'active':''} onClick={()=>jump(i)}><Icon/>{s}{i===4&&<em>{pending.length}</em>}</button></React.Fragment>
  })}
  <footer><b className="avatar">TC</b><div>{t('Администратор','Administrator')}<small>{t('Демо-режим','Demo mode')}</small></div></footer>
 </aside>
 <main>
  <header><button className="mobile" onClick={()=>open(true)} aria-label={t('Меню','Menu')}><Menu/></button><span>{t('Панель администратора','Admin panel')}</span><ChevronRight/>{labels[page]}
  <div className="tools"><button onClick={()=>{language(!en); document.documentElement.lang=en?'ru':'en'}}><Globe/>{en?'EN':'RU'}</button>
  <button aria-label={t('Тема','Theme')} onClick={()=>theme(!dark)}>{dark?<Sun/>:<Moon/>}</button>
  <button aria-label={labels[4]} onClick={()=>jump(4)}><Bell/>{!!pending.length&&<i/>}</button></div></header>
  <article>
   <div className="row heading"><h1>{page===0?t('Обзор платформы','Platform overview'):labels[page]}</h1>
   {!page&&<div className="tools"><label className="btn"><CalendarDays/><select aria-label={t('Период','Period')} value={days} onChange={e=>period(+e.target.value)}>{[7,30,90].map(d=><option key={d} value={d}>{t('Последние '+d+' дней','Last '+d+' days')}</option>)}</select><ChevronDown/></label>
   <button className="primary" onClick={exportReport}><Download/>{t('Экспорт','Export')}</button></div>}</div>
   {!page&&<>
   <div className="stats">{metrics.map((label,i)=>{
    const Icon=[Users,FileText,FolderOpen,Eye][i]
    const Trend=changes[i]>0?TrendingUp:TrendingDown
    return <section key={i} style={{color:colors[i]}}>
    <div><b><Icon/></b><span>{label}</span></div><strong>{format(values[i])}</strong>
    <span className={changes[i]>0?'up':'down'}><Trend/>{changes[i]>0?'+':''}{changes[i].toLocaleString(en?'en':'ru')}%</span>
    <svg className="spark" viewBox="0 0 100 50" preserveAspectRatio="none">
    <defs><linearGradient id={'g'+i} x2="0" y2="1"><stop stopColor={colors[i]} stopOpacity=".24"/><stop offset="1" stopColor={colors[i]} stopOpacity="0"/></linearGradient></defs>
    <path d={path(series[i],100,50,90)+' L100 50H0Z'} fill={'url(#g'+i+')'}/>
    <path d={path(series[i],100,50,90)} stroke="currentColor" fill="none" strokeWidth="2.2"/></svg></section>
   })}</div>
   <div className="charts"><Chart t={t} days={days} en={en}/>
   <section className="donut"><h2>{t('Статусы статей','Article status')}</h2>
    <div className="ring"><div><strong>{format(values[1])}</strong>{t('Всего статей','Total articles')}</div></div>
    {[t('Публичные','Public'),t('Приватные','Private'),t('По ссылке','Link only'),t('Заблокированы','Blocked')].map((s,i)=><div className="key" key={i}><i style={{background:colors[i]}}/>{s}<b>{format(i===0?values[1]-[.27,.13,.02].reduce((a,p)=>a+Math.round(values[1]*p),0):Math.round(values[1]*[0,.27,.13,.02][i]))}</b><span>{[58,27,13,2][i]}%</span></div>)}
   </section></div></>}

   {page<=4&&<section className="table">
    <div className="row">{page===0?<><h2>{t('Очередь модерации','Moderation queue')} <em>{pending.length}</em></h2>
    <button className="link" onClick={()=>jump(4)}>{t('Все жалобы','All reports')}<ArrowRight/></button></>:<label className="btn"><Search/><input placeholder={t('Поиск','Search')} value={search} onChange={e=>query(e.target.value)}/></label>}</div>
    <div className="scroll"><table><thead><tr>{[page===1?t('Профиль','Profile'):page===3?t('Проект','Project'):t('Статья','Article'),page===1?labels[2]:t('Автор','Author'),queue?t('Причина','Reason'):page===2?t('Доступ','Access'):labels[page===3?2:3],queue?t('Получена','Received'):t('Активность','Activity'),''].map((s,i)=><th key={i}>{s}</th>)}</tr></thead>
    <tbody>{list.map(i=><tr key={i} onClick={()=>{show(i);dialog.current?.showModal()}}>
     <td>{rows[i]}</td><td>{page===1?14+i:<><b className="avatar" style={{color:colors[i%4]}}>{names[i][1].toUpperCase()}</b>{names[i]}</>}</td>
     <td>{queue?<span className={'tag tag'+(i%3)}>{reasons[i]}</span>:page===2?resolved[i]===2?statuses[2]:t('Публичная','Public'):i+3}</td>
     <td>{queue&&resolved[i]?statuses[resolved[i]]:[5,18,42,64,80,105][i]+t(' мин назад',' min ago')}</td>
     <td><button aria-label={rows[i]}><ChevronRight/></button></td>
    </tr>)}</tbody></table></div>
    {!list.length&&<p>{search?t('Ничего не найдено','No matches'):t('Все жалобы обработаны','All reports reviewed')}</p>}
   </section>}
   {page===5&&<section>{[...events,'Обновлены настройки регистрации|Registration settings updated','Создана резервная копия|Backup created'].map((s,i)=><p key={i}>{s.split('|')[+en]}</p>)}</section>}
   {page===6&&<section>{settings.map(pair=>pair[+en]).map((s,i)=><p className="row" key={i}>{s}<button role="switch" aria-label={s} aria-checked={flags[i]} onClick={()=>{
     toggle(flags.map((v,j)=>i===j?!v:v))
     record(settings[i][0]+(flags[i]?' выключена':' включена'),settings[i][1]+(flags[i]?' disabled':' enabled'))
   }}><Check/></button></p>)}</section>}
   {page===7&&<section><h2>{t('Как работает макет','Using the demo')}</h2>
   <p>{t('Все данные вымышлены. Обновите страницу, чтобы сбросить изменения.','All data is fictional. Reload to reset the demo.')}</p>
   <p>{t('В обзоре выберите период и метрику. Экспорт сохранит четыре сводных показателя в CSV.','Choose a period and metric on the overview. Export saves four summary metrics as CSV.')}</p>
   <p>{t('В разделе «Модерация» откройте жалобу и выберите решение. Проверьте результат в журнале действий.','Open a report in Moderation and choose an action. Review the result in the activity log.')}</p></section>}
  </article>
 </main>
 <dialog ref={dialog}><div className="row"><h2>{rows[detail]}</h2><button aria-label={t('Закрыть','Close')} onClick={()=>dialog.current?.close()}><X/></button></div>
 {page!==1&&<p>{names[detail]}</p>}
 {queue?<><b>{reasons[detail]}</b><p>{notes[[0,1,2,0,2,0][detail]]}</p>
 {resolved[detail]?statuses[resolved[detail]]:<div className="tools"><button className="btn" onClick={()=>action(1)}>{t('Отклонить жалобу','Dismiss report')}</button><button className="primary" onClick={()=>action(2)}>{t('Скрыть статью','Block article')}</button></div>}</>:<>
 {page!==2&&<p>{labels[2]} · {page===1?14+detail:detail+3}</p>}
 {page!==3&&<p>{projects[detail]}</p>}
 <button className="link" onClick={()=>{dialog.current?.close();jump(page===1?2:1);query(names[detail])}}>{page===1?labels[2]:t('Профиль автора','Author profile')}<ArrowRight/></button></>}
 </dialog>
 </div>
}
createRoot(document.getElementById('root')!).render(<App/>)
