/**
 * @fileoverview One or several airport or navaid types at the MCP boundary.
 * @module mcp-server/tools/definitions/type-filter
 */

import { z } from '@cyanheads/mcp-ts-core';
import { matchesType } from '@/services/airport-data/airport-facets.js';
import { AIRPORT_TYPES, type TypeSelection } from '@/services/airport-data/types.js';

/** Keep scalar input in the advertised schema alongside a nonempty OR list. */
export function typeFilter<const T extends readonly string[]>(choices: T) {
  const value = z.enum(choices).describe('A single type.');
  const list = z
    .array(value)
    .min(1)
    .overwrite((values) => [...new Set(values)]);
  return z.union([value, list.describe('Match any listed type.')]).optional();
}

/** Dropping type restores open airports by default. An all-open list needs closed instead. */
export function airportTypeRemedy(selection: TypeSelection | undefined) {
  if (!selection) return;
  if (AIRPORT_TYPES.some((type) => type !== 'closed' && !matchesType(type, selection)))
    return 'drop';
  return matchesType('closed', selection) ? undefined : 'add-closed';
}

/** Preserve scalar notices and list each selection once. */
export function typeLabel(selection: TypeSelection): string {
  return typeof selection === 'string' ? selection : selection.join(' or ');
}
