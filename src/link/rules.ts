import type { Kind } from './classify';
import type { Trade } from './trades';

export interface Rule {
  id: string;
  /** matched against the task's own name */
  re: RegExp;
  kinds: Kind[];
  trade: Trade;
  remove?: boolean;
  /** match when the task itself carries no level although its ancestors might */
  anyLevel?: boolean;
  /** rules sharing a slot compete: an element keeps only the best-fitting task */
  slot?: string;
  /** task names that look similar but are not this work */
  not?: RegExp;
}

/** Tasks that never place anything in the model. */
export const IGNORE =
  /superintendent|project manager|\bstaff|submittal|procure|approv|shop drawing|inspect|permit|\btest|commission|reclamation|notification|pricing|meeting|mock-?up|survey|layout only|cut\/cap|make safe|abatement/i;

/**
 * Trade dictionary: how schedule wording maps to model components. Order does not
 * matter; every matching rule contributes. Kept deliberately readable so it can be
 * tuned per contractor.
 */
export const RULES: Rule[] = [
  // ── demolition / existing
  { id: 'demo', re: /\bdemo(lish|lition)?\b|dispose existing/i, kinds: ['existing'], trade: 'demo', remove: true },

  // ── site & foundations
  { id: 'footings', re: /footing|foundation wall|shear wall|deep footings|site wall/i, kinds: ['foundation'], trade: 'concrete', not: /excavat/i },
  { id: 'fdnWaterproof', re: /waterproof.*foundation|backfill foundation/i, kinds: ['foundation'], trade: 'concrete' },
  { id: 'sog', re: /slab on grade/i, kinds: ['slabOnGrade'], trade: 'concrete' },
  { id: 'deck', re: /composite deck|slab on deck|metal deck/i, kinds: ['deck'], trade: 'concrete' },
  { id: 'steel', re: /structural steel|steel frame/i, kinds: ['steel'], trade: 'steel' },
  { id: 'cmuShaft', re: /cmu shaft/i, kinds: ['cmu'], trade: 'concrete' },
  { id: 'cmuWalls', re: /cmu walls?/i, kinds: ['cmu'], trade: 'concrete' },
  { id: 'precast', re: /erect precast|precast concrete erection/i, kinds: ['precast'], trade: 'concrete' },

  // ── framing
  { id: 'frameWalls', re: /frame.*walls|frame walls|lgm track/i, kinds: ['extWall', 'structWall'], trade: 'framing' },
  { id: 'frameFloors', re: /frame.*floors?\b/i, kinds: ['floor'], trade: 'framing' },
  { id: 'frameRoof', re: /frame.*roof|roof.*sheathing/i, kinds: ['roofFrame'], trade: 'framing' },
  { id: 'interiorFraming', re: /interior framing|rough-?in \(/i, kinds: ['partition'], trade: 'framing' },

  // ── roofing
  { id: 'roofItems', re: /curbs|parapet|roof drains/i, kinds: ['roofItem'], trade: 'roofing' },
  { id: 'mainRoof', re: /main roof system/i, kinds: ['roofing', 'roofFrame'], trade: 'roofing' },
  { id: 'lowerRoof', re: /lower roof|terrace areas/i, kinds: ['terrace'], trade: 'roofing' },

  // ── envelope
  { id: 'avb', re: /\bavb\b|air.?vapor barrier|weather barrier/i, kinds: ['extWall'], trade: 'envelope' },
  { id: 'windows', re: /windows|curtain ?walls?|storefront/i, kinds: ['window', 'curtainWall', 'extDoor'], trade: 'envelope' },
  { id: 'flashing', re: /flashing|exterior insulation|mineral wool/i, kinds: ['extWall'], trade: 'envelope' },
  { id: 'facade', re: /fa[cç]ade|siding|cladding|exterior finishes/i, kinds: ['facade', 'extWall'], trade: 'envelope' },

  // ── vertical transport
  { id: 'elevators', re: /elevators?/i, kinds: ['elevator'], trade: 'vertical' },
  { id: 'stairs', re: /\bstairs?\b/i, kinds: ['stair', 'railing'], trade: 'vertical' },

  // ── MEP rough
  { id: 'roughHvac', re: /hvac rough|rough mep|rough-?in \(/i, kinds: ['hvac'], trade: 'mep' },
  { id: 'roughPlumb', re: /rough plumbing|plumbing rough|rough-?in \(/i, kinds: ['tub'], trade: 'mep' },
  { id: 'sprinklers', re: /sprinkler|fire protection/i, kinds: ['sprinkler'], trade: 'mep' },
  { id: 'roughElec', re: /electrical boxes|fire alarm complete rough|rough mep/i, kinds: ['electrical'], trade: 'mep' },
  { id: 'equipment', re: /generator|switchgear|electrical equipment|equipment fitout/i, kinds: ['equipment'], trade: 'mep' },

  // ── interiors
  { id: 'gwb', re: /hang gwb|drywall|gypsum/i, kinds: ['partition', 'structWall', 'ceiling'], trade: 'interior' },
  { id: 'act', re: /act grid|drop ceiling/i, kinds: ['ceiling'], trade: 'interior' },
  { id: 'paint', re: /prime ceilings|first coat|finish paint/i, kinds: ['partition', 'structWall'], trade: 'interior' },
  { id: 'doors', re: /install doors|doors, frames/i, kinds: ['door'], trade: 'finishes', slot: 'fitout' },
  { id: 'base', re: /flooring|finish trim/i, kinds: ['base'], trade: 'finishes', slot: 'fitout' },

  // ── finishes & fit-out
  { id: 'casework', re: /millwork|casework/i, kinds: ['casework'], trade: 'finishes', slot: 'fitout' },
  { id: 'counter', re: /counter ?tops?/i, kinds: ['counter'], trade: 'finishes', slot: 'fitout' },
  { id: 'mepFinish', re: /mep finishes|mep drops/i, kinds: ['light', 'plumbingFixture', 'diffuser'], trade: 'mep', slot: 'fitout' },
  { id: 'accessories', re: /bath accessories|running trim|door hardware/i, kinds: ['accessory'], trade: 'finishes', slot: 'fitout' },
  { id: 'appliances', re: /appliances/i, kinds: ['appliance'], trade: 'finishes', slot: 'fitout' },
  { id: 'blinds', re: /blinds|shades/i, kinds: ['shade'], trade: 'finishes', slot: 'fitout' },
  { id: 'signage', re: /signage/i, kinds: ['signage'], trade: 'finishes', slot: 'fitout' },
  { id: 'commonFinishes', re: /^finishes$/i, kinds: ['light', 'plumbingFixture', 'diffuser', 'shade', 'accessory', 'door', 'base', 'signage'], trade: 'finishes', slot: 'fitout' },
  { id: 'ffe', re: /powder puff|ff&e|furniture|move.?in/i, kinds: ['furniture'], trade: 'finishes', slot: 'fitout' },

  // ── site
  { id: 'paving', re: /bituminous|pavement|binder|paving|striping|landscap/i, kinds: ['site'], trade: 'site', anyLevel: true },
];
