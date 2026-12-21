const paths = {
  bell:'M18 8A6 6 0 0 0 6 8C6 14 3 15 3 17H21C21 15 18 14 18 8M10 21H14',
  ticket:'M3 5H21V9A3 3 0 0 0 21 15V19H3V15A3 3 0 0 0 3 9ZM9 15L15 9M9 9H9.1M15 15H15.1',
  coffee:'M3 9H17V16Q17 21 12 21H8Q3 21 3 16ZM17 10H19A3 3 0 0 1 19 16H17M6 3V6M10 3V6M14 3V6',
  bed:'M2 20V14Q2 11 5 11H19Q22 11 22 14V20M2 17H22M4 11V5H20V11M12 5V11',
  fuel:'M3 21H15M5 21V3H13V21M5 10H13M13 12H15Q17 12 17 14V17A2 2 0 0 0 21 17V8L17 4M21 11L18 8V6',
  cart:'M2 4H5L8 16H19L22 8H6M9 20H9.5M18 20H18.5',
  plus:'M5 12H19M12 5V19',
  close:'M6 6L18 18M18 6L6 18',
  arrow:'M6 18L18 6M7 6H18V17',
  select:'M8 9L12 5L16 9M8 15L12 19L16 15',
  search:'M17 17L21 21M19 11A8 8 0 1 1 3 11A8 8 0 1 1 19 11',
  file:'M14 3H5V21H19V8ZM14 3V8H19M12 10V17M9 14L12 17L15 14',
  check:'M4 12L10 18L20 6',
  copy:'M8 8H20V21H8ZM4 16V3H15',
  edit:'M4 16L16 4L20 8L8 20H4ZM13 7L17 11',
  card:'M2 5H22V19H2ZM2 10H22M6 15H10',
  info:'M21 12A9 9 0 1 1 3 12A9 9 0 0 1 21 12M12 11V16M12 7V7.5'
};
export function icon(name) {
  return '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"><path d="' + paths[name] + '"/></svg>';
}
export function merchantIcon(o) {
  const value = o.merchant + ' ' + (o.category || '');
  const name = /咖啡|餐|coffee|cafe|starbucks/i.test(value) ? 'coffee' :
    /酒店|住宿|hotel|marriott|inn\b/i.test(value) ? 'bed' :
    /油站|加油|fuel|gas\b/i.test(value) ? 'fuel' :
    /超市|商场|购物|market|shop|walmart/i.test(value) ? 'cart' : 'ticket';
  return '<span class="symbol ' + name + '">' + icon(name) + '</span>';
}
