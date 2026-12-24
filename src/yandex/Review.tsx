import {useState} from 'react'
import {inspectConflict,message,resolveConflict} from './sync'
import type {Review} from './queue'

const labels:Record<string,string>={title:'Название',notes:'Заметки',budgetLimit:'Бюджет',startDate:'Начало',endDate:'Окончание',
  destination:'Направление',place:'Место',trashedAt:'В корзине',packingList:'Список вещей',price:'Стоимость'}
function value(row:Review['local'],key:string){
  return !row?'Удалено':row[key]===undefined?'Не задано':JSON.stringify(row[key])
}

export default function Compare(){
  const [review,setReview]=useState<Review|null>(null)
  const [busy,setBusy]=useState(false)
  const [problem,setProblem]=useState('')
  async function act(choice?:'local'|'server'){
    setBusy(true)
    setProblem('')
    try{
      if(choice&&review){
        await resolveConflict(review,choice)
        setReview(null)
      }else{
        const next=await inspectConflict()
        setReview(next)
        if(!next)setProblem('Для файла или изолированных правок автоматическая замена недоступна. Очередь сохранена.')
      }
    }catch(e){
      setReview(null)
      setProblem((e as {status?:number}).status===409?'Данные изменились. Сравните версии ещё раз.':message(e))
    }finally{setBusy(false)}
  }
  const keys=review?[...new Set([...Object.keys(review.local??{}),...Object.keys(review.server??{})])]
    .filter(key=>!['id','tripId','updatedAt','createdAt'].includes(key)&&value(review.local,key)!==value(review.server,key)):[]
  return <section className="section" aria-label="Сверка правок" style={{overflowWrap:'anywhere'}}>
    {problem&&<p role="alert">{problem}</p>}
    {!review?<button className="btn" disabled={busy} onClick={()=>void act()}>Сравнить версии</button>:<>
      <h2>Сверка правок</h2>
      <p>{String(review.local?.title??review.server?.title??'Запись')}</p>
      {!keys.length&&<p>Содержимое совпадает. Отличаются служебные данные.</p>}
      {keys.map(key=><div key={key}><strong>{Object.hasOwn(labels,key)?labels[key]:key}</strong>
        <p>На устройстве · {value(review.local,key)}</p>
        <p>На сервере · {value(review.server,key)}</p></div>)}
      <p>Выбор относится ко всей записи. Остальные записи останутся в очереди.</p>
      <div className="form-actions">
        <button className="btn" disabled={busy} onClick={()=>void act('local')}>{review.local?'Отправить мою версию':'Подтвердить удаление'}</button>
        {review.canAccept&&<button className="btn" disabled={busy} onClick={()=>void act('server')}>Принять с сервера</button>}
        <button className="btn" disabled={busy} onClick={()=>setReview(null)}>Отложить</button>
      </div>
    </>}
  </section>
}
