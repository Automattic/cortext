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
					'Task "main"'   => array( 'type' => 'title' ),
					'Budget (€)'    => array( 'type' => 'number' ),
					'Made'          => array( 'type' => 'created_time' ),
					'Último cambio' => array( 'type' => 'last_edited_time' ),
					'Changed by'    => array( 'type' => 'last_edited_by' ),
					'Created'       => array( 'type' => 'rich_text' ),
					'Due'           => array( 'type' => 'date' ),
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

	public function test_a_linked_documents_properties_are_left_alone(): void {
		$this->assertSame(
			'prop("Title").length() + prop("Tasks").map(current.prop("Task \\"main\\"")).length()',
			$this->translator->translate( 'prop("Task \\"main\\"").length() + prop("Tasks").map(current.prop("Task \\"main\\"")).length()' )
		);
	}

	public function test_text_that_looks_like_a_reference_is_left_alone(): void {
		$this->assertSame(
			'"prop(\"Made\")" + prop("Budget (€)")',
			$this->translator->translate( '"prop(\"Made\")" + prop("Budget (€)")' )
		);
	}

	public function test_created_and_edited_times_read_cortexts_built_ins(): void {
		$this->assertSame(
			'dateBetween(prop("Last edited"), prop("Created"), "days")',
			$this->translator->translate( 'dateBetween(prop("Último cambio"), prop("Made"), "days")' )
		);
	}

	public function test_a_time_property_named_like_another_built_in_reads_its_own(): void {
		$translator = new FormulaTranslator(
			array(
				'properties' => array(
					'Last edited' => array( 'type' => 'created_time' ),
				),
			)
		);

		$this->assertSame( 'prop("Created")', $translator->translate( 'prop("Last edited")' ) );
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
			'edited by'             => array( 'prop("Changed by")' ),
			'named like a built-in' => array( 'prop("Created") + "!"' ),
			'linked built-in name'  => array( 'prop("Tasks").map(current.prop("Created by"))' ),
		);
	}

	/**
	 * Date tokens and units Cortext reads as Notion does.
	 *
	 * @dataProvider translated_date_expressions
	 *
	 * @param string $expression Notion expression.
	 */
	public function test_date_formats_and_units_are_translated( string $expression ): void {
		$this->assertSame( $expression, $this->translator->translate( $expression ) );
	}

	public static function translated_date_expressions(): array {
		return array(
			'formatDate tokens'           => array( 'formatDate(prop("Due"), "dddd, MMMM Do")' ),
			'dateBetween in weeks'        => array( 'dateBetween(prop("Due"), now(), "weeks")' ),
			'dateBetween in quarters'     => array( 'dateBetween(prop("Due"), now(), "quarters")' ),
			'dateBetween in milliseconds' => array( 'dateBetween(prop("Due"), now(), "Milliseconds")' ),
		);
	}
}
