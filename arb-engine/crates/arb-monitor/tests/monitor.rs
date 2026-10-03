use arb_monitor::*;

#[test]
fn monitor_transitions_to_degraded() {
    let mut m = Monitor::new();
    std::thread::sleep(std::time::Duration::from_millis(1));
    assert!(matches!(m.check(false), Health::Degraded(_)));
}
