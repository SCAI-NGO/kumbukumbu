// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Days and months as Moment names them in each language of the interface, which is how Obsidian fills a template's
 * `dddd`, `MMMM` and `Do` in its own: written out here rather than taken from `Intl`, whose short forms differ (`Sa`
 * where Moment writes `Sa.`, `Mär` for `März`), so that a diary kept on both sides reads the same.
 */
export type Names = {
  /** Sunday first, as `Date.getUTCDay` counts. */
  readonly weekdays: readonly string[];
  readonly weekdaysShort: readonly string[];
  readonly months: readonly string[];
  /** The month after a day (`D MMMM`), where the language declines it: Ukrainian's genitive. */
  readonly monthsOfDay?: readonly string[];
  readonly monthsShort: readonly string[];
  readonly ordinal: (day: number) => string;
};

const split = (s: string) => s.split("_");

const english: Names = {
  weekdays: split("Sunday_Monday_Tuesday_Wednesday_Thursday_Friday_Saturday"),
  weekdaysShort: split("Sun_Mon_Tue_Wed_Thu_Fri_Sat"),
  months: split("January_February_March_April_May_June_July_August_September_October_November_December"),
  monthsShort: split("Jan_Feb_Mar_Apr_May_Jun_Jul_Aug_Sep_Oct_Nov_Dec"),
  // 1st, 2nd, 3rd, 4th, 11th, 21st.
  ordinal: (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`,
};

const byLanguage: Record<string, Names> = {
  en: english,
  de: {
    weekdays: split("Sonntag_Montag_Dienstag_Mittwoch_Donnerstag_Freitag_Samstag"),
    weekdaysShort: split("So._Mo._Di._Mi._Do._Fr._Sa."),
    months: split("Januar_Februar_März_April_Mai_Juni_Juli_August_September_Oktober_November_Dezember"),
    monthsShort: split("Jan._Feb._März_Apr._Mai_Juni_Juli_Aug._Sep._Okt._Nov._Dez."),
    ordinal: (n) => `${n}.`,
  },
  fr: {
    weekdays: split("dimanche_lundi_mardi_mercredi_jeudi_vendredi_samedi"),
    weekdaysShort: split("dim._lun._mar._mer._jeu._ven._sam."),
    months: split("janvier_février_mars_avril_mai_juin_juillet_août_septembre_octobre_novembre_décembre"),
    monthsShort: split("janv._févr._mars_avr._mai_juin_juil._août_sept._oct._nov._déc."),
    ordinal: (n) => (n === 1 ? "1er" : String(n)),
  },
  es: {
    weekdays: split("domingo_lunes_martes_miércoles_jueves_viernes_sábado"),
    weekdaysShort: split("dom._lun._mar._mié._jue._vie._sáb."),
    months: split("enero_febrero_marzo_abril_mayo_junio_julio_agosto_septiembre_octubre_noviembre_diciembre"),
    monthsShort: split("ene._feb._mar._abr._may._jun._jul._ago._sep._oct._nov._dic."),
    ordinal: (n) => `${n}º`,
  },
  it: {
    weekdays: split("domenica_lunedì_martedì_mercoledì_giovedì_venerdì_sabato"),
    weekdaysShort: split("dom_lun_mar_mer_gio_ven_sab"),
    months: split("gennaio_febbraio_marzo_aprile_maggio_giugno_luglio_agosto_settembre_ottobre_novembre_dicembre"),
    monthsShort: split("gen_feb_mar_apr_mag_giu_lug_ago_set_ott_nov_dic"),
    ordinal: (n) => `${n}º`,
  },
  uk: {
    weekdays: split("неділя_понеділок_вівторок_середа_четвер_пʼятниця_субота"),
    weekdaysShort: split("нд_пн_вт_ср_чт_пт_сб"),
    months: split("січень_лютий_березень_квітень_травень_червень_липень_серпень_вересень_жовтень_листопад_грудень"),
    monthsOfDay: split("січня_лютого_березня_квітня_травня_червня_липня_серпня_вересня_жовтня_листопада_грудня"),
    monthsShort: split("січ_лют_бер_квіт_трав_черв_лип_серп_вер_жовт_лист_груд"),
    ordinal: (n) => `${n}-го`,
  },
  bg: {
    weekdays: split("неделя_понеделник_вторник_сряда_четвъртък_петък_събота"),
    weekdaysShort: split("нед_пон_вто_сря_чет_пет_съб"),
    months: split("януари_февруари_март_април_май_юни_юли_август_септември_октомври_ноември_декември"),
    monthsShort: split("яну_фев_мар_апр_май_юни_юли_авг_сеп_окт_ное_дек"),
    ordinal: (n) => {
      const [last, lastTwo] = [n % 10, n % 100];
      const suffix = lastTwo === 0 ? "ен" : lastTwo > 10 && lastTwo < 20 ? "ти" : last === 1 ? "ви" : last === 2 ? "ри" : last === 7 || last === 8 ? "ми" : "ти";
      return `${n}-${suffix}`;
    },
  },
  ja: {
    weekdays: split("日曜日_月曜日_火曜日_水曜日_木曜日_金曜日_土曜日"),
    weekdaysShort: split("日_月_火_水_木_金_土"),
    months: split("1月_2月_3月_4月_5月_6月_7月_8月_9月_10月_11月_12月"),
    monthsShort: split("1月_2月_3月_4月_5月_6月_7月_8月_9月_10月_11月_12月"),
    ordinal: (n) => `${n}日`,
  },
  pt: {
    weekdays: split("domingo_segunda-feira_terça-feira_quarta-feira_quinta-feira_sexta-feira_sábado"),
    weekdaysShort: split("dom_seg_ter_qua_qui_sex_sáb"),
    months: split("janeiro_fevereiro_março_abril_maio_junho_julho_agosto_setembro_outubro_novembro_dezembro"),
    monthsShort: split("jan_fev_mar_abr_mai_jun_jul_ago_set_out_nov_dez"),
    ordinal: (n) => `${n}º`,
  },
  ko: {
    weekdays: split("일요일_월요일_화요일_수요일_목요일_금요일_토요일"),
    weekdaysShort: split("일_월_화_수_목_금_토"),
    months: split("1월_2월_3월_4월_5월_6월_7월_8월_9월_10월_11월_12월"),
    monthsShort: split("1월_2월_3월_4월_5월_6월_7월_8월_9월_10월_11월_12월"),
    ordinal: (n) => `${n}일`,
  },
  sw: {
    weekdays: split("Jumapili_Jumatatu_Jumanne_Jumatano_Alhamisi_Ijumaa_Jumamosi"),
    weekdaysShort: split("Jpl_Jtat_Jnne_Jtan_Alh_Ijm_Jmos"),
    months: split("Januari_Februari_Machi_Aprili_Mei_Juni_Julai_Agosti_Septemba_Oktoba_Novemba_Desemba"),
    monthsShort: split("Jan_Feb_Mac_Apr_Mei_Jun_Jul_Ago_Sep_Okt_Nov_Des"),
    // Moment's `sw` has no ordinal of its own: the day as a number.
    ordinal: (n) => String(n),
  },
  // Moment's `zh-tw`: Taiwan's 週 for the short weekday, where the mainland writes 周.
  zh: {
    weekdays: split("星期日_星期一_星期二_星期三_星期四_星期五_星期六"),
    weekdaysShort: split("週日_週一_週二_週三_週四_週五_週六"),
    months: split("一月_二月_三月_四月_五月_六月_七月_八月_九月_十月_十一月_十二月"),
    monthsShort: split("1月_2月_3月_4月_5月_6月_7月_8月_9月_10月_11月_12月"),
    ordinal: (n) => `${n}日`,
  },
};

/** The names of `language` by its main tag (`de-AT` is German); English for one the interface doesn't speak. */
export const namesOf = (language: string): Names => byLanguage[language.split("-")[0]] ?? english;
