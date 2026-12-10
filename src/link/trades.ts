export type Trade =
  | 'site'
  | 'concrete'
  | 'steel'
  | 'framing'
  | 'roofing'
  | 'envelope'
  | 'mep'
  | 'interior'
  | 'finishes'
  | 'vertical'
  | 'demo';

export const TRADES: Record<Trade, { label: string; color: string }> = {
  site: { label: 'Site', color: '#7DB46C' },
  concrete: { label: 'Concrete', color: '#C69C72' },
  steel: { label: 'Steel', color: '#5E7FB8' },
  framing: { label: 'Framing', color: '#F2A23A' },
  roofing: { label: 'Roofing', color: '#9479D9' },
  envelope: { label: 'Envelope', color: '#2FB1A6' },
  mep: { label: 'MEP', color: '#EE6A5F' },
  interior: { label: 'Interiors', color: '#4FA3E3' },
  finishes: { label: 'Finishes', color: '#E879A6' },
  vertical: { label: 'Stairs & lifts', color: '#F4C430' },
  demo: { label: 'Demolition', color: '#8A8F98' },
};

export const TRADE_ORDER = Object.keys(TRADES) as Trade[];
