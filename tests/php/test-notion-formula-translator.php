<?php
/**
 * Tests for turning Notion formula expressions into Cortext ones.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Notion\FormulaTranslator;
use WorDBless\BaseTestCase;

final class Test_Notion_Formula_Translator extends BaseTestCase {

	private FormulaTranslator $translator;

	public function set_up(): void {
		parent::set_up();

		$this->translator = new FormulaTranslator(
			array(
				'properties' => array(
					'Task "main"' => array( 'type' => 'title' ),
					'Budget (€)'  => array( 'type' => 'number' ),
					'Made'        => array( 'type' => 'created_time' ),
					'Changed by'  => array( 'type' => 'last_edited_by' ),
					'Created'     => array( 'type' => 'rich_text' ),
					'Due'         => array( 'type' => 'date' ),
				),
			)
		);
	}

	public function test_the_title_points_at_cortexts_title(): void {
		$this->assertSame(
			'prop("Title") + " costs " + prop("Budget (€)")',
			$this->translator->translate( 'prop("Task \"main\"") + " costs " + prop("Budget (€)")' )
		);
	}

	public function test_text_that_looks_like_a_reference_is_left_alone(): void {
		$this->assertSame(
			'"prop(\"Made\")" + prop("Budget (€)")',
			$this->translator->translate( '"prop(\"Made\")" + prop("Budget (€)")' )
		);
	}

	/**
	 * Expressions that compile in Cortext but would calculate something
	 * else keep Notion's values instead.
	 *
	 * @dataProvider untranslated_expressions
	 *
	 * @param string $expression Notion expression.
	 */
	public function test_expressions_that_would_mean_something_else_arent_translated( string $expression ): void {
		$this->assertNull( $this->translator->translate( $expression ) );
	}

	public static function untranslated_expressions(): array {
		return array(
			'created time'                => array( 'dateBetween(now(), prop("Made"), "days")' ),
			'edited by'                   => array( 'prop("Changed by")' ),
			'named like a built-in'       => array( 'prop("Created") + "!"' ),
			'formatDate tokens'           => array( 'formatDate(prop("Due"), "dddd, MMMM Do")' ),
			'dateBetween in quarters'     => array( 'dateBetween(prop("Due"), now(), "quarters")' ),
			'dateBetween in milliseconds' => array( 'dateBetween(prop("Due"), now(), "Milliseconds")' ),
		);
	}

	public function test_date_between_in_units_cortext_has_is_translated(): void {
		$this->assertSame(
			'dateBetween(prop("Due"), now(), "weeks")',
			$this->translator->translate( 'dateBetween(prop("Due"), now(), "weeks")' )
		);
	}
}
