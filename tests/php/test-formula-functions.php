<?php
/**
 * Tests for Cortext formula evaluation helpers.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Formula\Evaluator;
use Cortext\Formula\Functions;
use WorDBless\BaseTestCase;

final class Test_Formula_Functions extends BaseTestCase {

	public function test_length_counts_utf8_characters(): void {
		$result = Functions::evaluate(
			'length',
			array(
				array(
					'value' => 'café',
					'type'  => 'text',
				),
			)
		);

		$this->assertSame( 4, $result['value'] );
	}

	public function test_date_start_and_end_read_the_edges_of_a_range(): void {
		$range  = array(
			'value' => '2026-03-01',
			'type'  => 'date',
			'end'   => '2026-03-05',
		);
		$single = array(
			'value' => '2026-03-09',
			'type'  => 'date',
		);

		$this->assertSame( '2026-03-01', Functions::evaluate( 'datestart', array( $range ) )['value'] );
		$this->assertSame( '2026-03-05', Functions::evaluate( 'dateend', array( $range ) )['value'] );
		$this->assertSame( '2026-03-09', Functions::evaluate( 'dateend', array( $single ) )['value'] );
		$this->assertSame( 'datetime', Functions::infer( 'dateend', array( array( 'type' => 'datetime' ) ) )['type'] );
	}

	public function test_date_edges_need_one_date(): void {
		$this->expectException( \Cortext\Formula\FormulaParseError::class );
		Functions::infer( 'datestart', array( array( 'type' => 'text' ) ) );
	}

	public function test_format_date_h_uses_twelve_hour_time(): void {
		$result = Functions::evaluate(
			'formatdate',
			array(
				array(
					'value' => '2026-05-23 14:30:00',
					'type'  => 'datetime',
				),
				array(
					'value' => 'h:mm A',
					'type'  => 'text',
				),
			)
		);

		$this->assertSame( '2:30 PM', $result['value'] );
	}

	public function test_date_between_truncates_negative_partial_units_toward_zero(): void {
		$result = Functions::evaluate(
			'datebetween',
			array(
				array(
					'value' => '2026-05-01 00:00:00',
					'type'  => 'datetime',
				),
				array(
					'value' => '2026-05-01 12:00:00',
					'type'  => 'datetime',
				),
				array(
					'value' => 'days',
					'type'  => 'text',
				),
			)
		);

		$this->assertSame( 0.0, $result['value'] );
	}

	public function test_text_plus_stringifies_booleans_like_concat(): void {
		$row = get_post(
			wp_insert_post(
				array(
					'post_type'   => 'post',
					'post_status' => 'private',
					'post_title'  => 'Formula row',
				)
			)
		);

		$evaluator = new Evaluator();
		$result    = $evaluator->evaluate(
			array(
				'node'     => 'binary',
				'operator' => '+',
				'type'     => 'text',
				'left'     => array(
					'node'  => 'literal',
					'type'  => 'checkbox',
					'value' => true,
				),
				'right'    => array(
					'node'  => 'literal',
					'type'  => 'text',
					'value' => '',
				),
			),
			$row
		);

		$this->assertSame( 'true', $result['value'] );

		$result = $evaluator->evaluate(
			array(
				'node'     => 'binary',
				'operator' => '+',
				'type'     => 'text',
				'left'     => array(
					'node'  => 'literal',
					'type'  => 'checkbox',
					'value' => false,
				),
				'right'    => array(
					'node'  => 'literal',
					'type'  => 'text',
					'value' => '',
				),
			),
			$row
		);

		$this->assertSame( 'false', $result['value'] );
	}

	public function test_now_compares_with_a_datetime_on_the_site_clock(): void {
		update_option( 'timezone_string', 'Europe/Madrid' );
		$field_id  = 9001;
		$row       = get_post(
			wp_insert_post(
				array(
					'post_type'   => 'post',
					'post_status' => 'private',
					'post_title'  => 'Formula row',
				)
			)
		);
		$evaluator = new Evaluator();
		$ast       = array(
			'node'     => 'binary',
			'operator' => '>',
			'type'     => 'checkbox',
			'left'     => array(
				'node' => 'call',
				'name' => 'now',
				'type' => 'datetime',
				'args' => array(),
			),
			'right'    => array(
				'node'     => 'prop',
				'field_id' => $field_id,
				'type'     => 'datetime',
			),
		);

		// Times the date picker sends: no offset, on the site's clock.
		update_post_meta( $row->ID, "field-{$field_id}", wp_date( 'Y-m-d\TH:i:s', time() - 30 * MINUTE_IN_SECONDS ) );
		$past = $evaluator->evaluate( $ast, $row );
		update_post_meta( $row->ID, "field-{$field_id}", wp_date( 'Y-m-d\TH:i:s', time() + 30 * MINUTE_IN_SECONDS ) );
		$future = $evaluator->evaluate( $ast, $row );
		delete_option( 'timezone_string' );

		$this->assertTrue( $past['value'] );
		$this->assertFalse( $future['value'] );
	}

	public function test_if_only_evaluates_selected_branch(): void {
		$row = get_post(
			wp_insert_post(
				array(
					'post_type'   => 'post',
					'post_status' => 'private',
					'post_title'  => 'Formula row',
				)
			)
		);

		$evaluator = new Evaluator();
		$result    = $evaluator->evaluate(
			array(
				'node' => 'call',
				'name' => 'if',
				'type' => 'number',
				'args' => array(
					array(
						'node'  => 'literal',
						'type'  => 'checkbox',
						'value' => false,
					),
					$this->divide_by_zero_ast(),
					array(
						'node'  => 'literal',
						'type'  => 'number',
						'value' => 0,
					),
				),
			),
			$row
		);

		$this->assertSame( 0, $result['value'] );
		$this->assertSame( 'number', $result['type'] );

		$result = $evaluator->evaluate(
			array(
				'node' => 'call',
				'name' => 'if',
				'type' => 'number',
				'args' => array(
					array(
						'node'  => 'literal',
						'type'  => 'checkbox',
						'value' => true,
					),
					array(
						'node'  => 'literal',
						'type'  => 'number',
						'value' => 10,
					),
					$this->divide_by_zero_ast(),
				),
			),
			$row
		);

		$this->assertSame( 10, $result['value'] );
		$this->assertSame( 'number', $result['type'] );
	}

	/**
	 * Builds an expression that divides by zero.
	 *
	 * @return array<string,mixed>
	 */
	private function divide_by_zero_ast(): array {
		return array(
			'node'     => 'binary',
			'operator' => '/',
			'type'     => 'number',
			'left'     => array(
				'node'  => 'literal',
				'type'  => 'number',
				'value' => 1,
			),
			'right'    => array(
				'node'  => 'literal',
				'type'  => 'number',
				'value' => 0,
			),
		);
	}
}
