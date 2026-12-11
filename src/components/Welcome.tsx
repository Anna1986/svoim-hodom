/** Public, deterministic content. Imported by Vite at build time: no DB, auth or browser imports. */
export const HOME_TITLE = 'Своим ходом — приложение для планирования путешествий и поездок'
export const HOME_DESCRIPTION = 'Планируйте путешествия онлайн. Создавайте маршруты по дням, храните билеты и бронирования, приглашайте попутчиков и контролируйте расходы. Всё путешествие в одном месте.'
export const HOME_HEADING = 'Планируйте путешествия своим ходом'
export const HOME_SUBTITLE = 'Ваш личный помощник в путешествиях. Маршруты, билеты, бронирования и планы на каждый день — в одном приложении.'
export function PlanningHelpContent({children,footer}: {children?: React.ReactNode;footer?: React.ReactNode}) {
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
    <div className="welcome-brand"><img src="./icon.svg" width="44" height="44" alt="" /> Своим ходом</div>
    <h1 className="welcome-title">{HOME_HEADING}</h1>
    <p className="welcome-sub">{HOME_SUBTITLE}</p>
    <a href="#/trips/new" className="btn btn-primary welcome-cta">Спланировать путешествие</a>
    <p className="muted small welcome-note">Это 5 минут и без регистрации</p>
    <p className="muted small">Планируйте самостоятельные поездки или собирайте документы и расписание путешествия в составе организованного тура.</p>
    <ul className="welcome-benefits">
      <li><span aria-hidden="true">📄</span><div><h2>Билеты и бронирования</h2>Храните файлы в одном месте. Загружайте PDF и фото для распознавания данных.</div></li>
      <li><span aria-hidden="true">🗺️</span><div><h2>Маршрут путешествия по дням</h2>Календарь, карта, события и достопримечательности помогут спланировать каждый день.</div></li>
      <li><span aria-hidden="true">👥</span><div><h2>Вместе с попутчиками</h2>Приглашайте близких и планируйте путешествие вместе или поделитесь маршрутом.</div></li>
    </ul>
    <p className="muted small">Контролируйте расходы в бюджете поездки и составьте список вещей, чтобы ничего не забыть.</p>
    <p className="welcome-trust">Бесплатно · без рекламы · работает без интернета</p>
    <PlanningHelpContent />
    <a href="#/settings" className="link welcome-login">У меня уже есть аккаунт — войти</a>
  </div>
}
