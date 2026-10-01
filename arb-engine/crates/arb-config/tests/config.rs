use arb_config::*;

#[test]
fn config_defaults_load() {
    let cfg = AppConfig::default();
    assert_eq!(cfg.env, "paper");
    assert_eq!(cfg.default_min_spread_bps, 5.0);
}
