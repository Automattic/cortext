<?php
/**
 * Tests for the translations of on-demand scripts.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\ScriptTranslations;
use WorDBless\BaseTestCase;

final class Test_On_Demand_Script_Translations extends BaseTestCase {

	private string $directory;

	public function set_up(): void {
		parent::set_up();
		$this->directory = get_temp_dir() . 'cortext-translations-' . wp_generate_password( 8, false );
		wp_mkdir_p( $this->directory );
		( new ScriptTranslations() )->register();
	}

	public function tear_down(): void {
		remove_all_filters( 'load_script_translations' );
		// phpcs:ignore WordPress.WP.AlternativeFunctions.unlink_unlink -- Removes this test's own files.
		array_map( 'unlink', glob( $this->directory . '/*.json' ) );
		// phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_rmdir -- Removes this test's own directory.
		rmdir( $this->directory );
		parent::tear_down();
	}

	/**
	 * Every listed script's translations load with the script that requests it.
	 *
	 * @dataProvider provide_scripts
	 *
	 * @param string   $handle    Script handle.
	 * @param string   $entry     Path of the registered script.
	 * @param string[] $on_demand Paths of its on-demand scripts.
	 */
	public function test_loads_the_on_demand_translations_with_the_script( string $handle, string $entry, array $on_demand ): void {
		$file     = $this->write_translations( $entry, array( $entry => array( 'Traducido' ) ) );
		$expected = array( $entry => array( 'Traducido' ) );
		foreach ( $on_demand as $path ) {
			$this->write_translations( $path, array( $path => array( 'Bajo demanda' ) ) );
			$expected[ $path ] = array( 'Bajo demanda' );
		}
		$this->write_translations( 'build/other.js', array( 'Other' => array( 'Otro' ) ) );

		$messages = $this->load( $file, $handle );

		$this->assertSame( 'es', $messages['']['lang'] );
		unset( $messages[''] );
		$this->assertSame( $expected, $messages );
	}

	public static function provide_scripts(): array {
		$cases = array();
		foreach ( ScriptTranslations::SCRIPTS as $handle => $script ) {
			$cases[ $handle ] = array( $handle, $script['entry'], $script['on_demand'] );
		}
		return $cases;
	}

	public function test_works_when_the_pack_has_no_on_demand_files(): void {
		$file = $this->write_translations( 'build/index.js', array( 'Home' => array( 'Inicio' ) ) );

		$this->assertSame( array( 'Inicio' ), $this->load( $file, 'cortext-shell' )['Home'] );
	}

	public function test_leaves_other_scripts_alone(): void {
		$file = $this->write_translations( 'build/index.js', array( 'Home' => array( 'Inicio' ) ) );
		$this->write_translations( 'build/editor.js', array( 'Bold' => array( 'Negrita' ) ) );

		$this->assertArrayNotHasKey( 'Bold', $this->load( $file, 'another-script' ) );
	}

	private function load( string $file, string $handle ): array {
		return json_decode( load_script_translations( $file, $handle, 'cortext' ), true )['locale_data']['messages'];
	}

	private function write_translations( string $script, array $messages ): string {
		$file = $this->directory . '/cortext-es_ES-' . md5( $script ) . '.json';
		$data = array( 'locale_data' => array( 'messages' => array( '' => array( 'lang' => 'es' ) ) + $messages ) );
		// phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_file_put_contents -- Creates an isolated test fixture.
		file_put_contents( $file, wp_json_encode( $data ) );
		return $file;
	}
}
