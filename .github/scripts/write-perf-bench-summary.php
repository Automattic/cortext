#!/usr/bin/env php
<?php
/**
 * Renders the backend perf bench JSON as the per-run job summary that gets
 * appended to GITHUB_STEP_SUMMARY.
 *
 * @package Cortext
 */

declare(strict_types=1);

$args         = parse_args( $argv );
$current_path = $args['current'] ?? 'artifacts/perf-bench.json';
$summary_path = $args['summary'] ?? getenv( 'GITHUB_STEP_SUMMARY' );

$output = build_output( $current_path );

// Annotations go to stdout only, so they show on the PR without cluttering the summary.
$current = load_report( $current_path, 'benchmark' );
foreach ( null === $current['report'] ? array() : loose_limits( $current['report'] ) as $loose ) {
	echo '::warning title=Performance budget can be tightened::' . $loose . "\n"; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- GitHub workflow command.
}

// phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- CLI markdown output for GitHub summaries stays unescaped.
echo $output;

if ( is_string( $summary_path ) && '' !== $summary_path ) {
	// phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_file_put_contents -- Standalone CI helper writes to GitHub's summary file.
	file_put_contents( $summary_path, $output, FILE_APPEND );
}

/**
 * @param array<int,string> $argv
 * @return array<string,string>
 */
function parse_args( array $argv ): array {
	$args = array();
	foreach ( array_slice( $argv, 1 ) as $arg ) {
		if ( ! str_starts_with( $arg, '--' ) ) {
			continue;
		}
		$parts = explode( '=', substr( $arg, 2 ), 2 );
		$key   = $parts[0] ?? '';
		if ( '' === $key ) {
			continue;
		}
		$args[ $key ] = $parts[1] ?? '1';
	}
	return $args;
}

function build_output( string $current_path ): string {
	$current = load_report( $current_path, 'benchmark' );
	if ( null === $current['report'] ) {
		return $current['message'];
	}

	return implode( "\n", benchmark_summary_lines( $current['report'] ) ) . "\n";
}

/**
 * @return array{report:?array<string,mixed>,message:string}
 */
function load_report( string $path, string $label ): array {
	if ( ! is_file( $path ) || 0 === filesize( $path ) ) {
		return array(
			'report'  => null,
			'message' => ucfirst( $label ) . " produced no output.\n",
		);
	}

	// phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents -- Standalone CI helper reading local artifacts.
	$raw = file_get_contents( $path );
	if ( false === $raw ) {
		return array(
			'report'  => null,
			'message' => "Could not read {$label} output.\n",
		);
	}

	$json = extract_json_object( $raw );
	if ( null === $json ) {
		return array(
			'report'  => null,
			'message' => ucfirst( $label ) . " output had no JSON.\n",
		);
	}

	$report = json_decode( $json, true );
	if ( ! is_array( $report ) ) {
		return array(
			'report'  => null,
			'message' => "Could not parse {$label} JSON: " . json_last_error_msg() . "\n",
		);
	}

	return array(
		'report'  => $report,
		'message' => '',
	);
}

function extract_json_object( string $raw ): ?string {
	$start = strpos( $raw, '{' );
	if ( false === $start ) {
		return null;
	}
	$depth     = 0;
	$in_string = false;
	$escaped   = false;
	$length    = strlen( $raw );
	for ( $i = $start; $i < $length; $i++ ) {
		$char = $raw[ $i ];
		if ( $in_string ) {
			if ( $escaped ) {
				$escaped = false;
			} elseif ( '\\' === $char ) {
				$escaped = true;
			} elseif ( '"' === $char ) {
				$in_string = false;
			}
			continue;
		}
		if ( '"' === $char ) {
			$in_string = true;
		} elseif ( '{' === $char ) {
			++$depth;
		} elseif ( '}' === $char ) {
			--$depth;
			if ( 0 === $depth ) {
				return substr( $raw, $start, $i - $start + 1 );
			}
		}
	}
	return null;
}

/**
 * @param array<string,mixed> $report
 * @return array<int,string>
 */
function benchmark_summary_lines( array $report ): array {
	$iterations = is_array( $report['iterations'] ?? null ) ? $report['iterations'] : array();
	$scenarios  = is_array( $report['scenarios'] ?? null ) ? $report['scenarios'] : array();
	$passed     = ! empty( $report['passed'] );
	$runs       = 'Each scenario ran ' . integer_value( $iterations['measured'] ?? null ) . ' times after ' . integer_value( $iterations['warmup'] ?? null ) . ' warm-up.';

	// Only the default suite has budgets. The others are reference numbers,
	// so they stay folded.
	$suite = (string) ( $report['suite'] ?? 'default' );
	$lines = 'default' === $suite
		? array(
			'## Performance benchmark: ' . ( $passed ? 'passed' : 'failed' ),
			'',
			"Fails when a scenario goes over its SQL or memory limit. Time is only a reference, because it depends on the runner. {$runs}",
			'',
		)
		: array(
			'<details><summary>Reference numbers: ' . escape_cell( $suite ) . ' suite</summary>',
			'',
			"Nothing here fails the job. {$runs}",
			'',
		);

	foreach ( (array) ( $report['failures'] ?? array() ) as $failure ) {
		if ( ! is_array( $failure ) ) {
			continue;
		}

		$scenario_id = (string) ( $failure['scenario'] ?? '' );
		$label       = $scenarios[ $scenario_id ]['label'] ?? $scenario_id;
		$metric      = (string) ( $failure['metric'] ?? '' );
		$lines[]     = '- ' . escape_cell( $label ) . ': ' . failure_metric_name( $metric ) . ' ' . failure_value( $metric, $failure['actual'] ?? null ) . ', limit ' . failure_value( $metric, $failure['budget'] ?? null ) . '. If that is expected, raise the limit to ' . failure_value( $metric, budget_for( $metric, (float) ( $failure['actual'] ?? 0 ) ) ) . '.';
	}

	$loose = loose_limits( $report );
	if ( count( $loose ) > 0 ) {
		if ( ! $passed ) {
			$lines[] = '';
		}
		$lines[] = 'These limits have more room than they need. Lower them in `includes/CLI/perf-budgets.json` so a regression back to the old numbers fails:';
		$lines[] = '';
		foreach ( $loose as $message ) {
			$lines[] = '- ' . $message;
		}
	}

	if ( ! $passed || count( $loose ) > 0 ) {
		$lines[] = '';
	}

	$scenario_rows = array();
	foreach ( $scenarios as $scenario ) {
		if ( ! is_array( $scenario ) ) {
			continue;
		}

		$budget          = is_array( $scenario['budget'] ?? null ) ? $scenario['budget'] : array();
		$scenario_rows[] = array(
			array() === $budget ? '' : ( ! empty( $scenario['passed'] ) ? '✅' : '❌' ),
			escape_cell( $scenario['label'] ?? '' ),
			with_limit( integer_value( $scenario['sql_queries_p95'] ?? null ), isset( $budget['sql_queries_p95'] ) ? integer_value( $budget['sql_queries_p95'] ) : null ),
			with_limit( bytes_value( $scenario['memory_bytes_p95'] ?? null ), isset( $budget['memory_bytes_p95'] ) ? bytes_value( $budget['memory_bytes_p95'] ) : null ),
			number_value( $scenario['p50_ms'] ?? null, 1 ) . ' ms ± ' . number_value( $scenario['mad_ms'] ?? null, 1 ),
		);
	}

	$lines = array_merge(
		$lines,
		markdown_table(
			array( '', 'Scenario', 'SQL / limit', 'Memory / limit', 'Time (median ± MAD)' ),
			array( 'left', 'left', 'right', 'right', 'right' ),
			$scenario_rows
		)
	);

	$comparisons = is_array( $report['comparisons'] ?? null ) ? $report['comparisons'] : array();
	if ( count( $comparisons ) > 0 ) {
		$lines[] = '';
		$lines[] = '### Full vs. ID-only row responses';
		$lines[] = '';

		$comparison_rows = array();
		foreach ( $comparisons as $case_id => $comparison ) {
			if ( ! is_array( $comparison ) ) {
				continue;
			}

			$comparison_rows[] = array(
				escape_cell( $comparison['label'] ?? $case_id ),
				escape_cell( (string) ( $comparison['full_scenario'] ?? '' ) . ' -> ' . (string) ( $comparison['ids_scenario'] ?? '' ) ),
				comparison_value(
					number_value( $comparison['full_p50_ms'] ?? null ),
					number_value( $comparison['ids_p50_ms'] ?? null ),
					percentage_value( $comparison['p50_reduction_pct'] ?? null )
				),
				comparison_value(
					number_value( $comparison['full_p95_ms'] ?? null ),
					number_value( $comparison['ids_p95_ms'] ?? null ),
					percentage_value( $comparison['p95_reduction_pct'] ?? null )
				),
				comparison_value(
					integer_value( $comparison['full_sql_queries_p95'] ?? null ),
					integer_value( $comparison['ids_sql_queries_p95'] ?? null ),
					integer_value( $comparison['sql_queries_p95_reduction'] ?? null )
				),
				comparison_value(
					bytes_value( $comparison['full_memory_bytes_p95'] ?? null ),
					bytes_value( $comparison['ids_memory_bytes_p95'] ?? null ),
					percentage_value( $comparison['memory_p95_reduction_pct'] ?? null )
				),
				comparison_value(
					bytes_value( $comparison['full_payload_bytes_p95'] ?? null ),
					bytes_value( $comparison['ids_payload_bytes_p95'] ?? null ),
					percentage_value( $comparison['payload_p95_reduction_pct'] ?? null )
				),
			);
		}

		$lines = array_merge(
			$lines,
			markdown_table(
				array( 'Case', 'Scenario pair: full -> IDs', 'p50 ms: full -> IDs (reduction)', 'p95 ms: full -> IDs (reduction)', 'SQL p95: full -> IDs (reduction)', 'Memory p95: full -> IDs (reduction)', 'Payload p95: full -> IDs (reduction)' ),
				array( 'left', 'left', 'right', 'right', 'right', 'right', 'right' ),
				$comparison_rows
			)
		);
	}

	$link_comparisons = is_array( $report['linkSuggestionComparisons'] ?? null ) ? $report['linkSuggestionComparisons'] : array();
	if ( count( $link_comparisons ) > 0 ) {
		$lines[] = '';
		$lines[] = '### Link suggestions: old enrichment vs. projected response';
		$lines[] = '';

		$link_rows = array();
		foreach ( $link_comparisons as $case_id => $comparison ) {
			if ( ! is_array( $comparison ) ) {
				continue;
			}

			$link_rows[] = array(
				escape_cell( $comparison['label'] ?? $case_id ),
				escape_cell( (string) ( $comparison['forced_scenario'] ?? '' ) . ' -> ' . (string) ( $comparison['projected_scenario'] ?? '' ) ),
				comparison_value(
					number_value( $comparison['forced_p50_ms'] ?? null ),
					number_value( $comparison['projected_p50_ms'] ?? null ),
					percentage_value( $comparison['p50_reduction_pct'] ?? null )
				),
				comparison_value(
					number_value( $comparison['forced_p95_ms'] ?? null ),
					number_value( $comparison['projected_p95_ms'] ?? null ),
					percentage_value( $comparison['p95_reduction_pct'] ?? null )
				),
				comparison_value(
					integer_value( $comparison['forced_sql_queries_p95'] ?? null ),
					integer_value( $comparison['projected_sql_queries_p95'] ?? null ),
					integer_value( $comparison['sql_queries_p95_reduction'] ?? null )
				),
				comparison_value(
					bytes_value( $comparison['forced_memory_bytes_p95'] ?? null ),
					bytes_value( $comparison['projected_memory_bytes_p95'] ?? null ),
					percentage_value( $comparison['memory_p95_reduction_pct'] ?? null )
				),
				comparison_value(
					bytes_value( $comparison['forced_payload_bytes_p95'] ?? null ),
					bytes_value( $comparison['projected_payload_bytes_p95'] ?? null ),
					percentage_value( $comparison['payload_p95_reduction_pct'] ?? null )
				),
			);
		}

		$lines = array_merge(
			$lines,
			markdown_table(
				array( 'Case', 'Scenario pair: forced -> projected', 'p50 ms: forced -> projected (reduction)', 'p95 ms: forced -> projected (reduction)', 'SQL p95: forced -> projected (reduction)', 'Memory p95: forced -> projected (reduction)', 'Payload p95: forced -> projected (reduction)' ),
				array( 'left', 'left', 'right', 'right', 'right', 'right', 'right' ),
				$link_rows
			)
		);
	}

	if ( 'default' !== $suite ) {
		$lines[] = '';
		$lines[] = '</details>';
	}

	return $lines;
}

function escape_cell( mixed $value ): string {
	return str_replace( array( '|', "\n", "\r" ), array( '\\|', ' ', ' ' ), (string) $value );
}

function number_value( mixed $value, int $decimals = 3 ): string {
	return is_numeric( $value ) ? number_format( (float) $value, $decimals, '.', '' ) : 'n/a';
}

function integer_value( mixed $value ): string {
	return is_numeric( $value ) ? (string) (int) $value : 'n/a';
}

function with_limit( string $actual, ?string $limit ): string {
	return null === $limit ? $actual : "{$actual} / {$limit}";
}

function bytes_value( mixed $value ): string {
	if ( ! is_numeric( $value ) ) {
		return 'n/a';
	}

	$bytes = (float) $value;
	if ( $bytes >= 1048576 ) {
		return number_format( $bytes / 1048576, 1, '.', '' ) . ' MiB';
	}

	if ( $bytes >= 1024 ) {
		return number_format( $bytes / 1024, 1, '.', '' ) . ' KiB';
	}

	return number_format( $bytes, 0, '.', '' ) . ' B';
}

function percentage_value( mixed $value ): string {
	return is_numeric( $value ) ? number_format( (float) $value, 1, '.', '' ) . '%' : 'n/a';
}

function comparison_value( string $full, string $ids, string $reduction ): string {
	return "{$full} -> {$ids} ({$reduction})";
}

/**
 * The limit a scenario should have for a measured value: the value plus the
 * larger of 10% or 3 queries, or of 25% or 64 KiB of memory, rounded up.
 * docs/getting-started.md describes the same rule.
 */
function budget_for( string $metric, float $actual ): int {
	if ( str_starts_with( $metric, 'sql_queries_' ) ) {
		return (int) max( ceil( $actual * 1.1 ), $actual + 3 );
	}

	return (int) ( ceil( max( $actual * 1.25, $actual + 65536 ) / 1024 ) * 1024 );
}

/**
 * Lists limits that leave more than twice the margin the rule gives, which
 * happens when a change makes a scenario cheaper and nobody lowers its limit.
 *
 * @param array<string,mixed> $report Benchmark report.
 * @return array<int,string>
 */
function loose_limits( array $report ): array {
	$messages = array();
	foreach ( (array) ( $report['scenarios'] ?? array() ) as $scenario ) {
		$budget = is_array( $scenario['budget'] ?? null ) ? $scenario['budget'] : array();
		foreach ( array( 'sql_queries_p95', 'memory_bytes_p95' ) as $metric ) {
			if ( ! isset( $budget[ $metric ], $scenario[ $metric ] ) ) {
				continue;
			}

			$actual    = (float) $scenario[ $metric ];
			$suggested = budget_for( $metric, $actual );
			if ( (float) $budget[ $metric ] - $actual > 2 * ( $suggested - $actual ) ) {
				$messages[] = escape_cell( $scenario['label'] ?? '' ) . ': ' . failure_metric_name( $metric ) . ' limit ' . failure_value( $metric, $budget[ $metric ] ) . ' can drop to ' . failure_value( $metric, $suggested ) . '.';
			}
		}
	}

	return $messages;
}

function failure_metric_name( string $metric ): string {
	$names = array(
		'sql_queries_p95'   => 'SQL queries',
		'memory_bytes_p95'  => 'memory',
		'payload_bytes_p95' => 'payload',
	);

	return $names[ $metric ] ?? $metric;
}

function failure_value( string $metric, mixed $value ): string {
	return str_starts_with( $metric, 'sql_queries_' ) ? integer_value( $value ) : bytes_value( $value );
}

/**
 * @param array<int,string>            $headers    Column headers.
 * @param array<int,string>            $alignments `left` or `right` per column.
 * @param array<int,array<int,string>> $rows       Pre-stringified cell values.
 * @return array<int,string>
 */
function markdown_table( array $headers, array $alignments, array $rows ): array {
	$widths = array_map( 'strlen', $headers );
	foreach ( $rows as $row ) {
		foreach ( $row as $index => $cell ) {
			$widths[ $index ] = max( $widths[ $index ] ?? 0, strlen( $cell ) );
		}
	}
	foreach ( $widths as $index => $width ) {
		$widths[ $index ] = max( 3, $width );
	}

	$format_row = static function ( array $row ) use ( $alignments, $widths ): string {
		foreach ( $row as $index => $cell ) {
			$pad_type      = 'right' === ( $alignments[ $index ] ?? 'left' ) ? STR_PAD_LEFT : STR_PAD_RIGHT;
			$row[ $index ] = str_pad( $cell, $widths[ $index ], ' ', $pad_type );
		}
		return '| ' . implode( ' | ', $row ) . ' |';
	};

	$separator = array();
	foreach ( $widths as $index => $width ) {
		$separator[] = 'right' === ( $alignments[ $index ] ?? 'left' )
			? str_repeat( '-', $width - 1 ) . ':'
			: str_repeat( '-', $width );
	}

	return array_merge(
		array( $format_row( $headers ), '| ' . implode( ' | ', $separator ) . ' |' ),
		array_map( $format_row, $rows )
	);
}
