/**
 * @fileoverview Field elevation bounds shared by airport and runway searches.
 * @module src/mcp-server/tools/definitions/field-elevation
 */

import { z } from '@cyanheads/mcp-ts-core';

/** Extend with safeExtend so both searches keep the range check. */
export const fieldElevation = z
  .object({
    min_elevation_ft: z
      .number()
      .optional()
      .describe(
        'Inclusive minimum airport field elevation in feet above mean sea level. Negative values are valid. Excludes unknown elevations.',
      ),
    max_elevation_ft: z
      .number()
      .optional()
      .describe(
        'Inclusive maximum airport field elevation in feet above mean sea level. Negative values are valid. Excludes unknown elevations.',
      ),
  })
  .check(({ value, issues }) => {
    const { min_elevation_ft: min, max_elevation_ft: max } = value;
    if (min !== undefined && max !== undefined && min > max) {
      issues.push({
        code: 'custom',
        input: value,
        message: `min_elevation_ft (${min}) must be less than or equal to max_elevation_ft (${max}).`,
      });
    }
  });

/** Preserve zero as an explicit boundary. */
export function elevationFilters({
  min_elevation_ft: min,
  max_elevation_ft: max,
}: z.infer<typeof fieldElevation>) {
  return {
    ...(min !== undefined && { minElevationFt: min }),
    ...(max !== undefined && { maxElevationFt: max }),
  };
}
