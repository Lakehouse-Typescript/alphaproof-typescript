import Init

set_option autoImplicit false
set_option maxHeartbeats 400000

theorem checked_and_associate : (∀ A B C : Prop, (A ∧ B) ∧ C → A ∧ (B ∧ C)) := by
  grind

#print axioms checked_and_associate

theorem checked_compose : (∀ P Q R : Prop, (Q → R) → (P → Q) → P → R) := by
  grind

#print axioms checked_compose

theorem checked_iff_symmetry : (∀ P Q : Prop, (P ↔ Q) → (Q ↔ P)) := by
  grind

#print axioms checked_iff_symmetry

theorem checked_map_equality : (∀ (f : Nat → Nat) (x y : Nat), x = y → f x = f y) := by
  intro h1
  intro h2
  intro h3
  intro h4
  grind

#print axioms checked_map_equality

theorem checked_sum_bound : (∀ x y : Nat, x + y ≤ 8 → 2 * x + y ≤ 16) := by
  omega

#print axioms checked_sum_bound

theorem checked_existence : (∀ a : Nat, ∃ b : Nat, a + b = a) := by
  intro h1
  exists 0

#print axioms checked_existence

theorem checked_closed_false : (¬ (17 * 19 = 321)) := by
  omega

#print axioms checked_closed_false

theorem checked_false_universal : (¬ (∀ n : Nat, n < 10)) := by
  simp
  constructor
  constructor

#print axioms checked_false_universal

theorem checked_mathd_numbertheory_1124 : (∀ (n : Nat) (h₀ : n ≤ 9) (h₁ : 18 ∣ 374 * 10 + n), n = 4) := by
  omega

#print axioms checked_mathd_numbertheory_1124

theorem checked_mathd_numbertheory_299 : (1 * 3 * 5 * 7 * 9 * 11 * 13 % 10 = 5) := by
  trivial

#print axioms checked_mathd_numbertheory_299

theorem checked_mathd_numbertheory_345 : ((2000 + 2001 + 2002 + 2003 + 2004 + 2005 + 2006) % 7 = 0) := by
  omega

#print axioms checked_mathd_numbertheory_345

theorem checked_mathd_numbertheory_207 : (8 * 9 ^ 2 + 5 * 9 + 2 = 695) := by
  trivial

#print axioms checked_mathd_numbertheory_207

theorem checked_mathd_numbertheory_34 : (∀ (x : Nat) (h₀ : x < 100) (h₁ : x * 9 % 100 = 1), x = 89) := by
  trivial

#print axioms checked_mathd_numbertheory_34

theorem checked_mathd_numbertheory_99 : (∀ (n : Nat) (h₀ : 2 * n % 47 = 15), n % 47 = 31) := by
  omega

#print axioms checked_mathd_numbertheory_99

theorem checked_mathd_numbertheory_212 : (16 ^ 17 * 17 ^ 18 * 18 ^ 19 % 10 = 8) := by
  omega

#print axioms checked_mathd_numbertheory_212

theorem checked_mathd_numbertheory_320 : (∀ (n : Nat) (h₀ : n < 101) (h₁ : 101 ∣ 123456 - n), n = 34) := by
  omega

#print axioms checked_mathd_numbertheory_320

theorem checked_amc12b_2002_p2 : (∀ (x : Int) (h₀ : x = 4), (3 * x - 2) * (4 * x + 1) - (3 * x - 2) * (4 * x) + 1 = 11) := by
  intro h1
  intro h2
  grind

#print axioms checked_amc12b_2002_p2

theorem checked_amc12a_2021_p3 : (∀ (x y : Nat) (h₀ : x + y = 17402) (h₁ : 10 ∣ x) (h₂ : x / 10 = y), ↑x - ↑y = (14238 : Int)) := by
  omega

#print axioms checked_amc12a_2021_p3

theorem checked_mathd_numbertheory_185 : (∀ (n : Nat) (h₀ : n % 5 = 3), 2 * n % 5 = 1) := by
  omega

#print axioms checked_mathd_numbertheory_185

theorem checked_mathd_numbertheory_582 : (∀ (n : Nat) (h₀ : 0 < n) (h₁ : 3 ∣ n), (n + 4 + (n + 6) + (n + 8)) % 9 = 0) := by
  omega

#print axioms checked_mathd_numbertheory_582
