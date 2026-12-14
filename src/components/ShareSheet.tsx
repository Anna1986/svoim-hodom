/** Legacy entrypoint deliberately inert while production public access is closed. */
export function ShareSheet({onClose}:{tripId:string;title:string;onClose:()=>void}) {
 return <div className="sheet-backdrop" onClick={onClose}><section className="sheet" role="dialog" aria-modal="true" aria-label="Публичные ссылки недоступны" onClick={e=>e.stopPropagation()}><div className="sheet-head"><h2>Публичные ссылки временно недоступны</h2><button className="icon-btn" onClick={onClose} aria-label="Закрыть">✕</button></div><p>Для совместной поездки пригласите попутчиков через раздел участников.</p><button className="btn" onClick={onClose}>Понятно</button></section></div>
}
