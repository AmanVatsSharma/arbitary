#[cfg(test)]
mod tests {
    use crate::matcher::*;

    #[test]
    fn trivial() {
        let m = ArbMatcher::new(MatcherConfig { min_spread_bps: 1.0 });
        assert!(m.min_spread_bps > 0.0);
    }
}
