import { IconCalendar, IconCompass } from './navigationIcons'

/** A public, explicitly illustrative journey. Never read or write account/trip data here. */
export function TravelExample() {
  return <figure className="route-product">
    <article className="route-trip-example" aria-label="Пример путешествия в Лиссабон">
      <img src="./images/lisbon-alfama-pencil.jpg" width="960" height="641"
        alt="Карандашная иллюстрация Лиссабона: крыши Алфамы, церкви и река Тежу" fetchPriority="high" />
      <header className="route-example-heading">
        <h2>Неделя в Лиссабоне</h2>
        <p><IconCalendar size={20}/><span>12–18 июня 2027</span></p>
      </header>
      <div className="route-example-event">
        <IconCompass size={24}/>
        <div>
          <p className="route-example-label">Ближайшее событие</p>
          <p className="route-example-event-title">Прогулка по Алфаме</p>
          <p className="route-example-time"><time dateTime="2027-06-13T10:00">13 июня, 10:00</time></p>
        </div>
      </div>
    </article>
    <figcaption>Пример путешествия. Данные для демонстрации.</figcaption>
  </figure>
}
