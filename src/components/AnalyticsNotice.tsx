export const explanation='Метрика получает обезличенные названия экранов и успешных действий, разрешённые источники переходов и технические данные браузера. Яндекс также видит IP-адрес соединения и может использовать технические cookies. Счётчик изолирован от данных поездок, форм и документов. Вебвизор, карта кликов и автоматический сбор ссылок выключены. Выбор можно изменить в профиле.'
export function AnalyticsNotice({onGrant,onDeny}: {onGrant?:()=>void;onDeny?:()=>void}) {
  return <section className="section analytics-consent" aria-label="Согласие на аналитику">
    <p><b>Помогите улучшать «Своим ходом»</b></p>
    <p className="muted small">С вашего согласия подключим Яндекс Метрику для статистики посещений и успешных действий. Данные ваших поездок не передаются.</p>
    <details className="muted small"><summary>Подробнее о данных</summary><p>{explanation}</p><a href="https://yandex.ru/legal/metrica_termsofuse/" target="_blank" rel="noopener noreferrer">Условия Яндекс Метрики</a></details>
    <div className="form-actions">
      <button className="btn btn-primary" onClick={onGrant}>Разрешить аналитику</button>
      <button className="btn" onClick={onDeny}>Без аналитики</button>
    </div>
  </section>
}
