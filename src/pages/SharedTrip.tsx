import { Link } from 'react-router-dom'
import { CabinetIcon } from '../components/CabinetIcon'
/** No fetch, private components, files or old share payloads while P0 is active. */
export default function SharedTrip() {
 return <section className="cabinet-empty"><CabinetIcon name="shield" size={36}/><h1>Срок действия ссылки завершён</h1><p className="muted">Публичные ссылки временно недоступны. Для совместной поездки попросите владельца пригласить вас как попутчика.</p><Link className="btn" to="/">Открыть «Своим ходом»</Link></section>
}
