import { planningRequestsOpen } from '../planningAvailability'
import { TravelExample } from './TravelExample'
import { IconSuitcase, IconCompass, IconUser } from './navigationIcons'
/** Public, deterministic content. Imported by Vite at build time: no DB, auth or browser imports. */
export const HOME_TITLE = 'Своим ходом — приложение для планирования путешествий и поездок'
export const HOME_DESCRIPTION = 'Планируйте путешествия онлайн. Создавайте маршруты по дням, храните билеты и бронирования, приглашайте попутчиков и контролируйте расходы. Всё путешествие в одном месте.'
export const HOME_HEADING = 'Планируйте путешествия своим ходом'
export const HOME_SUBTITLE = 'Ваш личный помощник в путешествиях. Маршруты, билеты, бронирования и планы на каждый день — в одном приложении.'
export function PlanningHelpContent({children,footer}: {children?: React.ReactNode;footer?: React.ReactNode}) {
  if(!planningRequestsOpen)return children||footer ? <section className="section">
    <div className="form-actions">{children}</div>
    {footer}
  </section> : null
  return <section className="section planning-help">
    <h2>Помощь в планировании</h2>
    <p className="muted">Подготовим путешествие под ваши даты, бюджет и интересы: маршрут, проживание, места и план по дням.</p>
    <div className="form-actions">
      <a href="#/planning/new" className="btn btn-primary">Заказать план путешествия</a>
      {children}
    </div>
    {footer}
  </section>
}
export function Welcome() {
  return <div className="welcome">
    <section className="route-hero" aria-labelledby="home-heading">
      <div className="route-hero-copy">
        <h1 className="welcome-title" id="home-heading">{HOME_HEADING}</h1>
        <p className="route-hero-title"><span>Все путешествия.</span><span>Все планы под рукой</span></p>
        <p className="welcome-sub">{HOME_SUBTITLE}</p>
        <a href="#/trips/new" className="btn btn-primary welcome-cta">Спланировать путешествие</a>
      </div>
      <TravelExample />
    </section>
    <div className="route-intro">
      <p className="welcome-note"><strong>Это 5 минут и без регистрации</strong></p>
      <p>Планируйте самостоятельные поездки или собирайте документы и расписание путешествия в составе организованного тура.</p>
    </div>
    <ul className="welcome-benefits">
      <li><span aria-hidden="true"><IconSuitcase size={24}/></span><div><h2>Билеты и бронирования</h2>Храните файлы в одном месте. Загружайте PDF и фото для распознавания данных.</div></li>
      <li><span aria-hidden="true"><IconCompass size={24}/></span><div><h2>Маршрут путешествия по дням</h2>Календарь, карта, события и достопримечательности помогут спланировать каждый день.</div></li>
      <li><span aria-hidden="true"><IconUser size={24}/></span><div><h2>Вместе с попутчиками</h2>Приглашайте близких и планируйте путешествие вместе или поделитесь маршрутом.</div></li>
    </ul>
    <div className="route-home-footer">
      <p>Контролируйте расходы в бюджете поездки и составьте список вещей, чтобы ничего не забыть.</p>
      <p className="welcome-trust">Бесплатно · без рекламы · работает без интернета</p>
    </div>
    <PlanningHelpContent />
    <a href="#/settings" className="link welcome-login">У меня уже есть аккаунт — войти</a>
    <p className="route-photo-credit">Фото Лиссабона: <a href="https://commons.wikimedia.org/wiki/File:View_from_Miradouro_de_Santa_Luzia,_Lisbon,_20250603_2015_9043.jpg" target="_blank" rel="noopener noreferrer">Jakub Hałun</a>, <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer">CC BY 4.0</a>. Кадрирование при отображении.</p>
  </div>
}
